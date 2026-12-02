import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getLibraryDb, getMetaValue, setMetaValue, type SqliteDatabase } from '../libraryDb'
import { mainFilePathKey } from '../filePathComparison'
import { hashFileSha256 } from '../curatedLibrarySync/hashFile'
import { requireRekordboxDesktopLibraryProbe } from './rekordboxDesktopLibrary/detect'
import { runRekordboxDesktopHelper } from './rekordboxDesktopLibrary/helper'
import {
  playerTagKeyAvailable,
  type PlayerTag,
  type PlayerTagEdit,
  type PlayerTagSelection,
  type PlayerTagTarget,
  type PlayerTagView
} from '../../shared/playerTags'

import {
  extractCommentTags,
  type CommentTagMapping,
  type CommentTagPreview,
  type CommentTagTrack
} from '../../shared/commentTags'

const prefix = 'player_tags_v1:'
const catalogKey = prefix + 'catalog'
const groupsKey = prefix + 'groups'
type TrackRecord = {
  fileSize?: number
  filePath: string
  targetPath?: string
  known: string[]
  changes: Record<string, boolean>
}
type RemoteCatalog = {
  tags: { remoteId: string; name: string; category: string }[]
  groups: string[]
}
const hashes = new Map<string, { signature: string; promise: Promise<string> }>()
async function identify(filePath: string, knownStat?: import('node:fs').Stats) {
  if (!path.isAbsolute(filePath)) throw new Error('请选择本地音频文件。')
  const stat = knownStat ?? (await fs.stat(filePath))
  if (!stat.isFile()) throw new Error('找不到音频文件。')
  const key = mainFilePathKey(filePath)
  const signature = [stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino].join(':')
  const hit = hashes.get(key)
  if (hit?.signature === signature) return hit.promise
  const promise = hashFileSha256(filePath)
  hashes.set(key, { signature, promise })
  if (hashes.size > 128) hashes.delete(hashes.keys().next().value!)
  try {
    return await promise
  } catch (error) {
    if (hashes.get(key)?.promise === promise) hashes.delete(key)
    throw error
  }
}
function database() {
  const db = getLibraryDb()
  if (!db) throw new Error('请先打开 Track Studio 音乐库。')
  return db
}
function read<T>(db: SqliteDatabase, key: string, initial: T): T {
  const raw = getMetaValue(db, key)
  return raw === null ? initial : JSON.parse(raw)
}
function catalog(db: SqliteDatabase): PlayerTag[] {
  return read(db, catalogKey, [
    { id: 'warmup', name: '暖场', key: '', pinned: true },
    { id: 'vocal', name: '女声', key: '', pinned: true },
    { id: 'peak', name: '高峰', key: '', pinned: true }
  ])
}
const recordKey = (hash: string) => prefix + 'track:' + hash
const remoteKey = (filePath: string) => prefix + 'remote:' + mainFilePathKey(filePath)
function loadRecord(db: SqliteDatabase, hash: string, filePath: string): TrackRecord {
  const stored = read<TrackRecord | null>(db, recordKey(hash), null)
  const imported = read<string[] | null>(db, remoteKey(filePath), null)
  return {
    filePath,
    fileSize: stored?.fileSize,
    targetPath: stored?.targetPath,
    known: stored?.known ?? imported ?? [],
    changes: stored?.changes ?? {}
  }
}
function saveRecord(db: SqliteDatabase, hash: string, record: TrackRecord) {
  localTagSizes.delete(db)
  setMetaValue(db, recordKey(hash), JSON.stringify(record))
}
async function identifySelection(targets: PlayerTagTarget[]) {
  const files = new Map<string, IdentifiedTrack>()
  for (const { filePath, hash: expectedHash } of targets) {
    const key = mainFilePathKey(filePath)
    let file = files.get(key)
    if (!file) {
      const stat = await fs.stat(filePath)
      file = { filePath, hash: await identify(filePath, stat), fileSize: stat.size }
      files.set(key, file)
    }
    if (expectedHash !== undefined && expectedHash !== file.hash)
      throw new Error('歌曲文件已变化，请刷新后重试。')
  }
  return [...files.values()]
}
type IdentifiedTrack = { filePath: string; hash: string; fileSize: number }

function selectionView(db: SqliteDatabase, files: IdentifiedTrack[]): PlayerTagSelection {
  const tags = catalog(db)
  const tracks = files.map(({ filePath, hash }) => {
    const record = loadRecord(db, hash, filePath)
    const selected = tags.filter((tag) => record.changes[tag.id] ?? record.known.includes(tag.id))
    return { filePath, hash, selected: selected.map((tag) => tag.id) }
  })
  return { tags, tracks }
}

// A size mismatch rules out a local SHA-256 match without reading the audio.
const localTagSizes = new WeakMap<SqliteDatabase, Set<number | null>>()
function getLocalTagSizes(db: SqliteDatabase) {
  const cached = localTagSizes.get(db)
  if (cached) return cached
  const sizes = db
    .prepare<{ size: number | null }>(
      "SELECT DISTINCT json_extract(value, '$.fileSize') AS size FROM meta WHERE key GLOB ?"
    )
    .all(prefix + 'track:*')
  const result = new Set(sizes.map((row) => row.size))
  localTagSizes.set(db, result)
  return result
}

export async function readPlayerTagFields(
  paths: string[],
  field: 'id' | 'name'
): Promise<Record<string, string[]>> {
  const db = database()
  const sizes = getLocalTagSizes(db)
  const tags = catalog(db)
  const entries: [string, string[]][] = []
  for (const filePath of new Set(paths)) {
    let ids = read<string[]>(db, remoteKey(filePath), [])
    if (sizes.size && path.isAbsolute(filePath)) {
      try {
        const stat = await fs.stat(filePath)
        if (stat.isFile() && (sizes.has(null) || sizes.has(stat.size))) {
          const hash = await identify(filePath, stat)
          const record = loadRecord(db, hash, filePath)
          ids = tags
            .filter((tag) => record.changes[tag.id] ?? record.known.includes(tag.id))
            .map((tag) => tag.id)
        }
      } catch (err) {
        if (
          !['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(
            (err as NodeJS.ErrnoException).code ?? ''
          )
        )
          throw err
      }
    }
    entries.push([filePath, tags.filter((tag) => ids.includes(tag.id)).map((tag) => tag[field])])
  }
  return Object.fromEntries(entries)
}

export async function playerTagSelection(paths: string[]): Promise<PlayerTagSelection> {
  const db = database()
  const files = await identifySelection(paths.map((filePath) => ({ filePath })))
  for (const { filePath, hash } of files) {
    const previous = read<TrackRecord | null>(db, recordKey(hash), null)
    if (
      previous &&
      mainFilePathKey(previous.filePath) !== mainFilePathKey(filePath) &&
      Object.keys(previous.changes).length &&
      !(await fs.stat(previous.filePath).catch(() => null))
    ) {
      db.transaction(() => saveRecord(db, hash, loadRecord(db, hash, filePath)))()
    }
  }
  return selectionView(db, files)
}

export async function playerTagView(filePath?: string): Promise<PlayerTagView> {
  const { tags, tracks } = await playerTagSelection(filePath ? [filePath] : [])
  return { tags, groups: read<string[]>(database(), groupsKey, []), track: tracks[0] }
}

function writeTagState(db: SqliteDatabase, file: IdentifiedTrack, id: string, enabled: boolean) {
  const record = loadRecord(db, file.hash, file.filePath)
  const known = record.known.includes(id)
  if ((record.changes[id] ?? known) === enabled) return
  record.changes[id] = enabled
  record.fileSize = file.fileSize
  saveRecord(db, file.hash, record)
}

export async function setPlayerTagSelection(
  targets: PlayerTagTarget[],
  id: string,
  enabled?: boolean
) {
  const db = database()
  if (
    (enabled !== undefined && typeof enabled !== 'boolean') ||
    !targets.length ||
    !catalog(db).some((tag) => tag.id === id)
  )
    throw new Error('无效的歌曲选区或标签。')
  const files = await identifySelection(targets)
  if (db !== database()) throw new Error('音乐库已切换，请重新选择歌曲。')
  const next =
    enabled ?? !selectionView(db, files).tracks.every((track) => track.selected.includes(id))
  db.transaction(() => {
    for (const file of files) writeTagState(db, file, id, next)
  })()
  return selectionView(db, files)
}

export async function previewCommentTags(paths: string[]): Promise<CommentTagPreview> {
  const db = database()
  const tracks: CommentTagTrack[] = []
  const unreadable: string[] = []
  const { readTrackSongInfo } = await import('./metadataEditor')
  const files = new Map(paths.map((filePath) => [mainFilePathKey(filePath), filePath]))
  for (const filePath of files.values()) {
    try {
      if (!path.isAbsolute(filePath)) throw new Error('Expected a local audio file')
      const before = await fs.stat(filePath)
      const song = await readTrackSongInfo(filePath)
      if (!song) throw new Error('Metadata unavailable')
      const terms = extractCommentTags(song.comment ?? '')
      if (!terms.length) continue
      const hash = await identify(filePath, before)
      const after = await fs.stat(filePath)
      if (
        before.size !== after.size ||
        before.ctimeMs !== after.ctimeMs ||
        before.mtimeMs !== after.mtimeMs ||
        before.ino !== after.ino
      )
        throw new Error('File changed during preview')
      tracks.push({ filePath, hash, terms })
    } catch {
      unreadable.push(filePath)
    }
  }
  if (db !== database()) throw new Error('音乐库已切换，请重新选择歌曲。')
  return { tracks, unreadable, tags: catalog(db) }
}

export async function applyCommentTags(tracks: CommentTagTrack[], mappings: CommentTagMapping[]) {
  const db = database()
  const choices = new Map(mappings.map(({ term, tagId }) => [term, tagId]))
  const selected = tracks.filter((track) => track.terms.some((term) => choices.has(term)))
  if (selected.some(({ hash }) => !/^[a-f\d]{64}$/i.test(hash)))
    throw new Error('请重新读取歌曲备注。')
  const files = await identifySelection(selected)
  if (db !== database()) throw new Error('音乐库已切换，请重新选择歌曲。')
  const termsByPath = new Map(
    selected.map((track) => [mainFilePathKey(track.filePath), track.terms])
  )
  return db.transaction(() => {
    const tags = catalog(db)
    const targets = new Map<string, string>()
    let created = false
    for (const [term, tagId] of choices) {
      if (!term || extractCommentTags('#' + term)[0] !== term) throw new Error('无效的备注标记。')
      let tag =
        tagId === null
          ? tags.find((item) => !item.category && item.name === term)
          : tags.find((item) => item.id === tagId)
      if (!tag && tagId !== null) throw new Error('标签已变化，请重新预览。')
      if (!tag) {
        tag = { id: randomUUID(), name: term, key: '', pinned: true }
        tags.push(tag)
        created = true
      }
      targets.set(term, tag.id)
    }
    if (created) setMetaValue(db, catalogKey, JSON.stringify(tags))
    for (const file of files) {
      for (const term of termsByPath.get(mainFilePathKey(file.filePath)) ?? []) {
        const id = targets.get(term)
        if (id) writeTagState(db, file, id, true)
      }
    }
    return files.length
  })()
}

export async function togglePlayerTag(filePath: string, expectedHash: string, id: string) {
  const db = database()
  const [file] = await identifySelection([{ filePath, hash: expectedHash }])
  if (!catalog(db).some((tag) => tag.id === id)) throw new Error('标签不存在。')
  const record = loadRecord(db, file.hash, filePath)
  db.transaction(() =>
    writeTagState(db, file, id, !(record.changes[id] ?? record.known.includes(id)))
  )()
}
function deletePlayerTag(db: SqliteDatabase, tags: PlayerTag[], id: string) {
  db.transaction(() => {
    const records = db.prepare<{ key: string; value: string }>(
      'SELECT key, value FROM meta WHERE key GLOB ?'
    )
    const trackPrefix = prefix + 'track:'
    for (const row of records.all(trackPrefix + '*')) {
      const record: TrackRecord = JSON.parse(row.value)
      if (!record.known.includes(id) && !Object.hasOwn(record.changes, id)) continue
      record.known = record.known.filter((tag) => tag !== id)
      delete record.changes[id]
      saveRecord(db, row.key.slice(trackPrefix.length), record)
    }
    for (const row of records.all(prefix + 'remote:*')) {
      const known: string[] = JSON.parse(row.value)
      if (known.includes(id))
        setMetaValue(db, row.key, JSON.stringify(known.filter((tag) => tag !== id)))
    }
    setMetaValue(db, catalogKey, JSON.stringify(tags.filter((tag) => tag.id !== id)))
  })()
}
export function editPlayerTag(edit: PlayerTagEdit) {
  const db = database(),
    tags = catalog(db)
  if (edit.kind === 'addGroup') {
    const name = edit.name.trim()
    const groups = read<string[]>(db, groupsKey, [])
    if (!name || name.length > 64 || groups.includes(name) || tags.some((t) => t.category === name))
      throw new Error('分组名称为空、重复或过长。')
    setMetaValue(db, groupsKey, JSON.stringify([...groups, name]))
    return
  }
  const category = edit.kind === 'add' || edit.kind === 'move' ? (edit.category ?? '').trim() : ''
  if (
    category &&
    !read<string[]>(db, groupsKey, []).includes(category) &&
    !tags.some((t) => t.category === category)
  )
    throw new Error('分组不存在。')
  if (edit.kind === 'add') {
    const name = edit.name.trim()
    if (
      !name ||
      name.length > 64 ||
      tags.some((t) => t.name === name && (t.category || '') === category)
    )
      throw new Error('标签名称为空、同组重复或过长。')
    tags.push({ id: randomUUID(), name, category, key: '', pinned: true })
  } else {
    const tag = tags.find((t) => t.id === edit.id)
    if (!tag) throw new Error('标签不存在。')
    if (edit.kind === 'delete') return deletePlayerTag(db, tags, edit.id)
    if (edit.kind === 'move') {
      if (
        tags.some((t) => t.id !== tag.id && t.name === tag.name && (t.category || '') === category)
      )
        throw new Error('目标分组中已有同名标签。')
      if (tag.remoteId) tag.remoteCategory ??= tag.category
      tag.category = category
    } else if (edit.kind === 'key') {
      const key = edit.key.toUpperCase()
      if (
        key &&
        (!playerTagKeyAvailable(key) || tags.some((t) => t.id !== tag.id && t.key === key))
      )
        throw new Error('此键已被占用。')
      tag.key = key
    } else if (edit.kind === 'pin') tag.pinned = edit.pinned
    else throw new Error('无效的标签操作。')
  }
  setMetaValue(db, catalogKey, JSON.stringify(tags))
}
async function bridgeTarget() {
  const { dbPath, dbDir } = await requireRekordboxDesktopLibraryProbe()
  return { dbPath, dbDir }
}
export async function importPlayerTags() {
  const db = database(),
    target = await bridgeTarget()
  const request = target
  const remote = await runRekordboxDesktopHelper<RemoteCatalog, typeof request>(
    'read-my-tags',
    request
  )
  if (database() !== db) throw new Error('音乐库已切换，请重新导入。')
  db.transaction(() => {
    const tags = catalog(db)
    for (const r of remote.tags) {
      let tag = tags.find(
        (t) => t.remoteId === r.remoteId && (!t.remoteDb || t.remoteDb === target.dbPath)
      )
      if (
        !tag &&
        remote.tags.filter((v) => v.name === r.name && v.category === r.category).length === 1
      )
        tag = tags.find((t) => !t.remoteId && t.name === r.name && t.category === r.category)
      if (!tag && remote.tags.filter((v) => v.name === r.name).length === 1)
        tag = tags.find((t) => !t.remoteId && !t.category && t.name === r.name)
      if (!tag) {
        tag = { id: randomUUID(), name: r.name, key: '', pinned: false }
        tags.push(tag)
      }
      const keepLocalGroup = tag.remoteCategory !== undefined && tag.category !== tag.remoteCategory
      Object.assign(tag, r, {
        category: keepLocalGroup ? tag.category : r.category,
        remoteCategory: r.category,
        remoteDb: target.dbPath
      })
    }
    setMetaValue(db, catalogKey, JSON.stringify(tags))
    const groups = new Set([...read<string[]>(db, groupsKey, []), ...remote.groups])
    setMetaValue(db, groupsKey, JSON.stringify([...groups]))
  })()
}
type TrackBinding = { tags: Record<string, string> }
const bindingKey = (target: string, hash: string) => prefix + 'binding:' + target + ':' + hash

export function rememberWrittenTagIds(
  db: SqliteDatabase,
  target: string,
  bindings: { hash: string; tags: Record<string, string> }[]
) {
  db.transaction(() => {
    for (const { hash, tags } of bindings) {
      const key = bindingKey(target, hash)
      const bound = read<TrackBinding>(db, key, { tags: {} })
      for (const [id, remote] of Object.entries(tags)) {
        if (remote) bound.tags[id] = remote
        else delete bound.tags[id]
      }
      setMetaValue(db, key, JSON.stringify(bound))
    }
  })()
}

function tagTransfer(
  db: SqliteDatabase,
  tags: PlayerTag[],
  target: string,
  filePath: string,
  hash: string
) {
  const record = loadRecord(db, hash, filePath)
  const bound = read<TrackBinding | null>(db, bindingKey(target, hash), null)
  const changes = tags.flatMap((tag) => {
    const enabled = record.changes[tag.id] ?? record.known.includes(tag.id)
    if (!enabled && !bound?.tags[tag.id] && record.changes[tag.id] !== false) return []
    const remoteId =
      bound?.tags[tag.id] || (!tag.remoteDb || tag.remoteDb === target ? tag.remoteId : '')
    return [{ id: tag.id, name: tag.name, category: tag.category, remoteId, enabled }]
  })
  return changes
}

export async function tagsForPlaylistWrite(paths: string[], target: string) {
  const db = getLibraryDb()
  const result = new Map<string, { hash: string; changes: ReturnType<typeof tagTransfer> }>()
  if (!db) return result
  const tags = catalog(db)
  const sizes = getLocalTagSizes(db)
  for (const filePath of new Set(paths)) {
    const stat = await fs.stat(filePath)
    if (!sizes.has(null) && !sizes.has(stat.size) && !getMetaValue(db, remoteKey(filePath)))
      continue
    const hash = await identify(filePath, stat)
    const changes = tagTransfer(db, tags, target, filePath, hash)
    if (changes.length) result.set(filePath, { hash, changes })
  }
  if (database() !== db) throw new Error('音乐库已切换，请重新选择曲目。')
  return result
}
