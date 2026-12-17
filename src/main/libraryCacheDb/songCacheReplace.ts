import { isDeepStrictEqual } from 'node:util'
import { getLibraryDb } from '../libraryDb'
import { log } from '../log'
import { runTracedSync } from '../services/mainProcessActivityTraceState'
import type { ISongInfo } from '../../types/globals'
import {
  normalizeInfoJsonFilePath,
  resolveAbsoluteFilePath,
  resolveAbsoluteListRoot,
  resolveFilePathInput,
  resolveListRootInput
} from './pathResolvers'
import { markPlaylistViewSnapshotContentStale } from './playlistViewSnapshot'
import {
  normalizeSongCacheInfoForStorage,
  stripSetPlaylistOnlySongFields
} from './songCacheInfoStorage'
import type { SongCacheEntry } from './types'

type Update =
  | { kind: 'scan'; baseline: ReadonlyMap<string, SongCacheEntry>; complete: boolean }
  | {
      kind: 'track-numbers'
      baseline: ReadonlyMap<string, SongCacheEntry>
      requireFullOrder: boolean
    }

type Options = { markSnapshotStale?: boolean; update?: Update }
type Row = { filePath: string; size: number; mtimeMs: number; infoJson: string }

function matchesFile(a: Row, b: Row) {
  return a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 1
}

function matchesRow(a: Row, b: Row) {
  return a.size === b.size && a.mtimeMs === b.mtimeMs && a.infoJson === b.infoJson
}

function parseInfo(row: Row): ISongInfo | null {
  try {
    const info = JSON.parse(row.infoJson) as ISongInfo
    return info && typeof info === 'object' && !Array.isArray(info) ? info : null
  } catch {
    return null
  }
}

function mergeScanRow(incoming: Row, latest: Row, before?: Row): Row {
  if (!before) return parseInfo(latest) ? latest : incoming
  if (matchesRow(latest, before)) return incoming
  if (!matchesFile(latest, incoming) && !matchesFile(latest, before)) return latest
  const info = parseInfo(incoming)
  const current = parseInfo(latest)
  if (!info || !current) return incoming
  const previous = parseInfo(before)
  // 跨文件版本只继承歌单字段，分析结果必须绑定原文件身份。
  const userFields = ['playlistTrackNumber', 'addedAtMs', 'rating', 'colorId', 'colorName']
  const fields =
    previous && matchesFile(latest, incoming)
      ? new Set([...Object.keys(previous), ...Object.keys(current)])
      : userFields
  for (const field of fields) {
    if (field === 'filePath') continue
    const value = Reflect.get(current, field)
    if (isDeepStrictEqual(value, previous ? Reflect.get(previous, field) : undefined)) continue
    if (value === undefined) Reflect.deleteProperty(info, field)
    else Reflect.set(info, field, value)
  }
  return {
    ...incoming,
    infoJson: JSON.stringify(normalizeSongCacheInfoForStorage(info, info.filePath))
  }
}

function mergeTrackNumberRow(incoming: Row, latest: Row): Row {
  const number = parseInfo(incoming)?.playlistTrackNumber
  const info = parseInfo(latest)
  if (!info) return incoming
  const sanitized = stripSetPlaylistOnlySongFields(info)
  if (sanitized === info && sanitized.playlistTrackNumber === number) return latest
  return { ...latest, infoJson: JSON.stringify({ ...sanitized, playlistTrackNumber: number }) }
}

export async function replaceSongCache(
  listRoot: string,
  entries: Map<string, SongCacheEntry>,
  options: Options = {}
): Promise<boolean> {
  const db = getLibraryDb()
  const resolvedRoot = db && resolveListRootInput(listRoot)
  if (!db || !resolvedRoot) return false
  const listRootKey = resolvedRoot.key
  const listRootAbs = resolvedRoot.abs || resolveAbsoluteListRoot(listRootKey)
  const legacyRoot = resolvedRoot.legacyAbs === listRootKey ? undefined : resolvedRoot.legacyAbs
  const update = options.update
  const prepareRows = (source: ReadonlyMap<string, SongCacheEntry>) => {
    const rows = new Map<string, Row>()
    for (const [filePath, entry] of source) {
      const resolved = resolveFilePathInput(listRootAbs, filePath)
      if (!resolved) continue
      const absFilePath = resolveAbsoluteFilePath(listRootKey, resolved.key)
      const infoJson = normalizeInfoJsonFilePath(
        JSON.stringify(normalizeSongCacheInfoForStorage(entry.info, absFilePath)),
        absFilePath
      )
      rows.set(resolved.key, {
        filePath: resolved.key,
        size: entry.size,
        mtimeMs: entry.mtimeMs,
        infoJson
      })
    }
    return rows
  }
  try {
    return runTracedSync('sqlite:song-cache-replace', () => {
      const incoming = prepareRows(entries)
      const baseline = update && prepareRows(update.baseline)
      const select = db.prepare<Row>(
        'SELECT file_path AS filePath, size, mtime_ms AS mtimeMs, info_json AS infoJson FROM song_cache WHERE list_root = ?'
      )
      const upsert = db.prepare(
        'INSERT INTO song_cache (list_root, file_path, size, mtime_ms, info_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(list_root, file_path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, info_json = excluded.info_json'
      )
      const removeEntry = db.prepare('DELETE FROM song_cache WHERE list_root = ? AND file_path = ?')
      const removeRoot = db.prepare('DELETE FROM song_cache WHERE list_root = ?')
      // 在同一 SQLite 写事务内比较当前行并落盘，worker 与主进程都使用这份规则。
      const run = db.transaction(() => {
        const existing = new Map(select.all(listRootKey).map((row) => [row.filePath, row]))
        if (update?.kind === 'track-numbers' && update.requireFullOrder) {
          for (const filePath of incoming.keys()) {
            if (baseline?.has(filePath) && !existing.has(filePath)) return null
          }
          for (const [filePath, latest] of existing) {
            if (incoming.has(filePath)) continue
            const before = baseline?.get(filePath)
            if (!before || !matchesRow(latest, before)) return null
          }
        }
        let changed = false
        if (legacyRoot && !update) {
          changed = removeRoot.run(legacyRoot).changes > 0
        }
        for (const [filePath, row] of incoming) {
          const latest = existing.get(filePath)
          const before = baseline?.get(filePath)
          if (!latest && before) continue
          const next =
            latest && update?.kind === 'scan'
              ? mergeScanRow(row, latest, before)
              : latest && update?.kind === 'track-numbers'
                ? mergeTrackNumberRow(row, latest)
                : row
          if (latest && matchesRow(latest, next)) continue
          upsert.run(listRootKey, filePath, next.size, next.mtimeMs, next.infoJson)
          changed = true
        }
        if (update?.kind === 'scan' && !update.complete) return changed
        for (const [filePath, latest] of existing) {
          if (incoming.has(filePath)) continue
          const before = baseline?.get(filePath)
          if (baseline && (!before || !matchesRow(latest, before))) continue
          removeEntry.run(listRootKey, filePath)
          changed = true
        }
        return changed
      })
      const changed = run.immediate()
      if (changed === null) return false
      if (changed && options.markSnapshotStale !== false) {
        markPlaylistViewSnapshotContentStale(listRootKey)
      }
      return true
    })
  } catch (error) {
    log.error('[sqlite] song cache replace failed', error)
    return false
  }
}
