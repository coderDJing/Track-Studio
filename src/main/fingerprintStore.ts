import { createHash, randomUUID } from 'node:crypto'
import fs = require('fs-extra')
import path = require('path')
import store from './store'
import { getLibraryDb, getMetaValue, setMetaValue } from './libraryDb'
import { log } from './log'
import type { SqliteDatabase } from './libraryDb'
import {
  copyTrackForFolderExport,
  readFolderExportDestination
} from './services/folderExportTargets'
import {
  resolveFingerprintMode,
  type FingerprintBackup,
  type FingerprintExportReceipt,
  type FingerprintImportReceipt,
  type FingerprintMode
} from '../shared/fingerprints'

// 旧版指纹文件仅用于迁移读取：
// - 数据文件：songFingerprintV2_YYYYMMDDHHMMSSSSS_UUID.json
// - 指针文件：latest.meta（内容仅一行：当前数据文件名）

const DATA_PREFIX = 'songFingerprintV2_'
const META_FILE = 'latest.meta'

const MIGRATION_META_PREFIX = 'fingerprints_migrated_'
const COLLECTION_HASH_CACHE_PREFIX = 'fingerprints_collection_hash_cache_'
const COLLECTION_HASH_REGEX = /^[a-f0-9]{64}$/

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

let mutationQueue: Promise<unknown> = Promise.resolve()
export function withFingerprintListMutation<T>(task: () => Promise<T> | T): Promise<T> {
  const nextTask = mutationQueue.then(task, task)
  mutationQueue = nextTask.then(
    () => undefined,
    () => undefined
  )
  return nextTask
}

const getCurrentMode = () => resolveFingerprintMode(store.settingConfig?.fingerprintMode)

function requireDatabase() {
  const db = getLibraryDb()
  if (!db) throw new Error('FINGERPRINT_DATABASE_UNAVAILABLE')
  return db
}

export function getFingerprintListForMode(mode: FingerprintMode): Promise<string[]> {
  return withFingerprintListMutation(() => loadList(mode, { throwOnError: true }))
}

export async function getCollectionHashForSync(mode = getCurrentMode()): Promise<{
  hash: string
  fingerprints: string[]
}> {
  return withFingerprintListMutation(async () => {
    const db = requireDatabase()
    await migrateLegacyIfNeeded(db, mode)
    const fingerprints = Array.from(
      new Set(readListFromDb(db, mode).map((item) => item.toLowerCase()))
    )
    const cached = readCollectionHashCache(db, mode)
    if (cached && !cached.dirty && isValidCollectionHash(cached.hash)) {
      return { hash: cached.hash, fingerprints }
    }
    const hash = calculateCollectionHashForSet(fingerprints)
    writeCollectionHashCache(db, mode, { hash, dirty: false })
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

export async function loadList(
  mode = getCurrentMode(),
  options?: { throwOnError?: boolean }
): Promise<string[]> {
  try {
    const db = requireDatabase()
    await migrateLegacyIfNeeded(db, mode)
    return readListFromDb(db, mode)
  } catch (error) {
    if (options?.throwOnError) throw error
    log.error('[fingerprint] sqlite load failed', error)
    return []
  }
}

export async function replaceFingerprintList(
  list: string[],
  mode = getCurrentMode()
): Promise<string[]> {
  return withFingerprintListMutation(async () => {
    const next = normalizeList(list)
    const db = requireDatabase()
    await migrateLegacyIfNeeded(db, mode)
    db.transaction(() => {
      db.prepare('DELETE FROM fingerprints WHERE mode = ?').run(mode)
      const insert = db.prepare('INSERT OR IGNORE INTO fingerprints (mode, hash) VALUES (?, ?)')
      for (const hash of next) insert.run(mode, hash)
      markCollectionHashDirty(db, mode)
    })()
    if (mode === getCurrentMode()) store.songFingerprintList = next
    return next
  })
}

export async function unionFingerprintList(extra: string[], mode = getCurrentMode()) {
  return (await unionFingerprintListWithStats(extra, mode)).fingerprints
}

export function unionFingerprintListWithStats(
  extra: string[],
  mode = getCurrentMode(),
  beforeWrite?: () => void
) {
  return withFingerprintListMutation(async () => {
    const db = requireDatabase()
    beforeWrite?.()
    await migrateLegacyIfNeeded(db, mode)
    beforeWrite?.()
    const current = readListFromDb(db, mode)
    const existing = new Set(current)
    const incoming = normalizeList(extra)
    const additions = incoming.filter((item) => !existing.has(item))
    if (additions.length) {
      db.transaction(() => {
        const insert = db.prepare('INSERT OR IGNORE INTO fingerprints (mode, hash) VALUES (?, ?)')
        for (const hash of additions) insert.run(mode, hash)
        markCollectionHashDirty(db, mode)
      })()
    }
    const fingerprints = [...current, ...additions]
    if (mode === getCurrentMode()) store.songFingerprintList = fingerprints
    return {
      fingerprints,
      totalBefore: current.length,
      totalAfter: fingerprints.length,
      addedCount: additions.length,
      alreadyExistingCount: incoming.length - additions.length
    }
  })
}

const isFingerprintList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

export async function readFingerprintFile(filePath: string): Promise<string[]> {
  const file = await readFingerprintBackup(filePath)
  return file.fingerprints
}

async function readFingerprintBackup(
  filePath: string
): Promise<FingerprintBackup | { fingerprints: string[]; mode?: undefined }> {
  const entries: unknown = await fs.readJSON(filePath)
  if (isFingerprintList(entries)) return { fingerprints: entries }
  if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
    const { version, mode, fingerprints } = entries as Partial<FingerprintBackup>
    if (version === 1 && (mode === 'pcm' || mode === 'file') && isFingerprintList(fingerprints)) {
      return { version, mode, fingerprints }
    }
  }
  throw new SyntaxError('FINGERPRINT_INVALID_BACKUP')
}

export async function exportSnapshot(
  destination: unknown,
  fileName: string,
  mode = getCurrentMode()
): Promise<FingerprintExportReceipt> {
  const folder = await readFolderExportDestination(destination).catch((error) => {
    throw new Error('FINGERPRINT_EXPORT_DESTINATION_UNAVAILABLE', { cause: error })
  })
  const fingerprints = await getFingerprintListForMode(mode)
  const backup: FingerprintBackup = { version: 1, mode, fingerprints }
  const staged = path.join(folder, `.frkb-fingerprints-${randomUUID()}.tmp`)
  const file = await fs.open(staged, 'wx')
  try {
    try {
      await fs.writeFile(file, JSON.stringify(backup) + '\n', 'utf8')
    } finally {
      await fs.close(file)
    }
    const filePath = await copyTrackForFolderExport(staged, path.join(folder, fileName))
    return { filePath, count: fingerprints.length, mode }
  } finally {
    await fs.remove(staged).catch((error) => {
      log.error('[fingerprint] could not remove staged backup', { staged, error })
    })
  }
}

export async function importFromJsonFile(
  filePath: string,
  mode = getCurrentMode(),
  beforeWrite?: () => void
): Promise<FingerprintImportReceipt> {
  const backup = await readFingerprintBackup(filePath)
  if (backup.mode && backup.mode !== mode) throw new Error('FINGERPRINT_MODE_MISMATCH')
  const { addedCount, alreadyExistingCount, totalAfter } = await unionFingerprintListWithStats(
    backup.fingerprints,
    mode,
    beforeWrite
  )
  return { addedCount, alreadyExistingCount, totalAfter, mode }
}

export default {
  healAndPrepare,
  getFingerprintListForMode,
  loadList,
  exportSnapshot,
  importFromJsonFile,
  replaceFingerprintList,
  unionFingerprintList,
  unionFingerprintListWithStats,
  getCollectionHashForSync,
  calculateCollectionHashForSet,
  withFingerprintListMutation
}
