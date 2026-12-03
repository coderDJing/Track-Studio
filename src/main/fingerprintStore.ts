import { createHash } from 'crypto'
import fs = require('fs-extra')
import path = require('path')
import store from './store'
import { getLibraryDb, getMetaValue, setMetaValue } from './libraryDb'
import { log } from './log'
import type { SqliteDatabase } from './libraryDb'

// 旧版指纹文件仅用于迁移读取：
// - 数据文件：songFingerprintV2_YYYYMMDDHHMMSSSSS_UUID.json
// - 指针文件：latest.meta（内容仅一行：当前数据文件名）

const DATA_PREFIX = 'songFingerprintV2_'
const META_FILE = 'latest.meta'

type FingerprintMode = 'pcm' | 'file'

const MIGRATION_META_PREFIX = 'fingerprints_migrated_'
const COLLECTION_HASH_CACHE_PREFIX = 'fingerprints_collection_hash_cache_'
const COLLECTION_HASH_REGEX = /^[a-f0-9]{64}$/

function resolveMode(mode?: FingerprintMode): FingerprintMode {
  return mode === 'file' ? 'file' : 'pcm'
}

function normalizeList(list: string[]): string[] {
  return Array.from(new Set(list.map((m) => String(m))))
}

function getMigrationKey(mode: FingerprintMode): string {
  return `${MIGRATION_META_PREFIX}${mode}`
}

function getCollectionHashCacheKey(mode: FingerprintMode): string {
  return `${COLLECTION_HASH_CACHE_PREFIX}${mode}`
}

type CollectionHashCache = {
  hash: string
  dirty: boolean
}

function isValidCollectionHash(hash: string): boolean {
  return COLLECTION_HASH_REGEX.test(hash)
}

function parseCollectionHashCache(raw: string | null): CollectionHashCache | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const record = parsed as Record<string, unknown>
    const hash = typeof record.hash === 'string' ? record.hash.toLowerCase() : ''
    const dirty = record.dirty === true
    return { hash, dirty }
  } catch {
    return null
  }
}

function readCollectionHashCache(
  db: SqliteDatabase,
  mode: FingerprintMode
): CollectionHashCache | null {
  return parseCollectionHashCache(getMetaValue(db, getCollectionHashCacheKey(mode)))
}

function writeCollectionHashCache(
  db: SqliteDatabase,
  mode: FingerprintMode,
  cache: CollectionHashCache
): void {
  setMetaValue(db, getCollectionHashCacheKey(mode), JSON.stringify(cache))
}

function markCollectionHashDirty(db: SqliteDatabase, mode: FingerprintMode): void {
  const current = readCollectionHashCache(db, mode)
  writeCollectionHashCache(db, mode, {
    hash: current?.hash && isValidCollectionHash(current.hash) ? current.hash : '',
    dirty: true
  })
}

export function calculateCollectionHashForSet(fingerprints: string[]): string {
  if (!Array.isArray(fingerprints) || fingerprints.length === 0) {
    return createHash('sha256').update('', 'utf8').digest('hex')
  }
  const concatenated = fingerprints
    .map((fp) => String(fp).toLowerCase())
    .sort()
    .join('')
  return createHash('sha256').update(concatenated, 'utf8').digest('hex')
}

// 简单串行化队列，确保同一时间仅一次写入 / 读缓存
let writeQueue: Promise<unknown> = Promise.resolve()
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const nextTask = writeQueue.then(task, task)
  writeQueue = nextTask.then(
    () => undefined,
    () => undefined
  )
  return nextTask
}

let mutationQueue: Promise<unknown> = Promise.resolve()
export function withFingerprintListMutation<T>(task: () => Promise<T> | T): Promise<T> {
  const nextTask = mutationQueue.then(task, task)
  mutationQueue = nextTask.then(
    () => undefined,
    () => undefined
  )
  return nextTask
}

export async function getCollectionHashForSync(mode?: FingerprintMode): Promise<{
  hash: string
  fingerprints: string[]
}> {
  const resolvedMode = resolveMode(mode)
  return withFingerprintListMutation(async () => {
    const fingerprints = Array.from(
      new Set((store.songFingerprintList || []).map((item) => String(item).toLowerCase()))
    )
    const hash = await enqueue(async () => {
      const db = getLibraryDb()
      if (db) {
        const cached = readCollectionHashCache(db, resolvedMode)
        if (cached && cached.dirty === false && isValidCollectionHash(cached.hash)) {
          return cached.hash
        }
      }
      const nextHash = calculateCollectionHashForSet(fingerprints)
      if (db) {
        writeCollectionHashCache(db, resolvedMode, { hash: nextHash, dirty: false })
      }
      return nextHash
    })
    return { hash, fingerprints }
  })
}

async function legacyDirectoryNames(dir: string): Promise<string[]> {
  return fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
}

async function readLatestSnapshot(dir: string, names: string[], usePointer: boolean) {
  const versions = names.filter((name) => name.startsWith(DATA_PREFIX) && name.endsWith('.json'))
  if (usePointer && names.includes(META_FILE)) {
    const target = (await fs.readFile(path.join(dir, META_FILE), 'utf8')).trim()
    if (versions.includes(target)) return readFingerprintFile(path.join(dir, target))
    if (!versions.length) throw new Error(`找不到指纹快照：${path.join(dir, target)}`)
  }
  const latest = versions.sort().pop()
  return latest ? readFingerprintFile(path.join(dir, latest)) : []
}

async function readLegacyFingerprints(base: string, mode: FingerprintMode) {
  const dir = path.join(base, mode)
  const names = await legacyDirectoryNames(dir)
  const list = await readLatestSnapshot(dir, names, true)
  if (mode === 'file') return list
  const rootNames = await legacyDirectoryNames(base)
  const lists = [list, await readLatestSnapshot(base, rootNames, false)]
  for (const name of ['songFingerprint.json', 'songFingerprintV2.json']) {
    if (rootNames.includes(name)) lists.push(await readFingerprintFile(path.join(base, name)))
  }
  return normalizeList(lists.flat())
}

function readListFromDb(db: SqliteDatabase, mode: FingerprintMode): string[] {
  const rows = db
    .prepare<{ hash?: string }>('SELECT hash FROM fingerprints WHERE mode = ?')
    .all(mode)
  return rows.map((row) => String(row.hash || ''))
}

function writeListToDb(db: SqliteDatabase, mode: FingerprintMode, list: string[]): void {
  const insert = db.prepare('INSERT OR IGNORE INTO fingerprints (mode, hash) VALUES (?, ?)')
  const wipe = db.prepare('DELETE FROM fingerprints WHERE mode = ?')
  const run = db.transaction((items: string[]) => {
    wipe.run(mode)
    for (const hash of items) {
      insert.run(mode, hash)
    }
  })
  run(list)
}

async function migrateLegacyIfNeeded(db: SqliteDatabase, mode: FingerprintMode): Promise<void> {
  const key = getMigrationKey(mode)
  if (getMetaValue(db, key) === '1') return
  const root = store.databaseDir || store.settingConfig?.databaseUrl
  if (!root) throw new Error('指纹资料库路径不可用。')
  const legacy = await readLegacyFingerprints(path.join(root, 'songFingerprint'), mode)
  db.transaction(() => {
    if (getMetaValue(db, key) === '1') return
    const insert = db.prepare('INSERT OR IGNORE INTO fingerprints (mode, hash) VALUES (?, ?)')
    for (const hash of legacy) insert.run(mode, hash)
    if (legacy.length) markCollectionHashDirty(db, mode)
    setMetaValue(db, key, '1')
  })()
}

export async function healAndPrepare(): Promise<void> {
  const root = store.databaseDir || store.settingConfig?.databaseUrl
  if (!root) return
  const db = getLibraryDb()
  if (!db) throw new Error('指纹数据库未打开，无法迁移。')
  await migrateLegacyIfNeeded(db, 'pcm')
  await migrateLegacyIfNeeded(db, 'file')
  const base = path.join(root, 'songFingerprint')
  if (await fs.pathExists(base)) await fs.remove(base)
}

export async function loadList(mode?: FingerprintMode): Promise<string[]> {
  const resolvedMode = resolveMode(mode)
  const db = getLibraryDb()
  if (!db) {
    log.error('[fingerprint] sqlite not available, load skipped')
    return []
  }
  try {
    await migrateLegacyIfNeeded(db, resolvedMode)
    return readListFromDb(db, resolvedMode)
  } catch (error) {
    log.error('[fingerprint] sqlite load failed', error)
  }
  return []
}

export async function saveList(list: string[], mode?: FingerprintMode): Promise<void> {
  const resolvedMode = resolveMode(mode)
  return enqueue(async () => {
    const normalized = normalizeList(list)
    const db = getLibraryDb()
    if (!db) throw new Error('指纹数据库未打开，无法保存。')
    db.transaction(() => {
      writeListToDb(db, resolvedMode, normalized)
      setMetaValue(db, getMigrationKey(resolvedMode), '1')
      markCollectionHashDirty(db, resolvedMode)
    })()
  })
}

export async function replaceFingerprintList(
  list: string[],
  mode?: FingerprintMode
): Promise<string[]> {
  return withFingerprintListMutation(async () => {
    const next = normalizeList(list)
    await saveList(next, mode)
    store.songFingerprintList = next
    return next
  })
}

export async function unionFingerprintList(
  extra: string[],
  mode?: FingerprintMode
): Promise<string[]> {
  return (await unionFingerprintListWithStats(extra, mode)).fingerprints
}

export function unionFingerprintListWithStats(extra: string[], mode?: FingerprintMode) {
  return withFingerprintListMutation(async () => {
    const current = store.songFingerprintList || []
    const merged = new Set(current)
    const totalBefore = merged.size
    const incoming = new Set(extra.map(String))
    for (const fingerprint of incoming) merged.add(fingerprint)
    const addedCount = merged.size - totalBefore
    if (addedCount || current.length !== merged.size) {
      const next = Array.from(merged)
      await saveList(next, mode)
      store.songFingerprintList = next
    }
    return {
      fingerprints: store.songFingerprintList,
      totalBefore,
      totalAfter: merged.size,
      addedCount,
      alreadyExistingCount: incoming.size - addedCount
    }
  })
}

export async function exportSnapshot(toFilePath: string, list: string[]): Promise<void> {
  await fs.outputJSON(toFilePath, normalizeList(list))
}

export async function readFingerprintFile(filePath: string): Promise<string[]> {
  const entries: unknown = await fs.readJSON(filePath)
  if (!Array.isArray(entries) || !entries.every((item) => typeof item === 'string')) {
    throw new SyntaxError('Invalid fingerprint file')
  }
  return entries
}

export async function importFromJsonFile(filePath: string): Promise<string[]> {
  const entries = await readFingerprintFile(filePath)
  return unionFingerprintList(entries, resolveMode(store.settingConfig?.fingerprintMode))
}

export default {
  healAndPrepare,
  loadList,
  saveList,
  exportSnapshot,
  importFromJsonFile,
  replaceFingerprintList,
  unionFingerprintList,
  unionFingerprintListWithStats,
  getCollectionHashForSync,
  calculateCollectionHashForSet,
  withFingerprintListMutation
}
