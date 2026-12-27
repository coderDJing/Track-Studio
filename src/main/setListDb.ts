import { copySetCues, withSetCues, type SetItemCues } from './services/setItemCues'
import { v4 as uuidV4 } from 'uuid'
import path = require('path')
import { mainFilePathKey } from './filePathComparison'
import { getLibraryDb, isSqliteRow, type SqliteDatabase } from './libraryDb'
import { log } from './log'
import {
  DEFAULT_SET_AUTO_ORDER_PRIORITY,
  isSetAutoOrderPriority,
  isSetAutoOrderHarmonyOption,
  isSetAutoOrderView,
  type SetAutoOrderUndo,
  type SetAutoOrderView
} from '../shared/setAutoOrder'
import {
  applySetOrderBlockEdit,
  normalizeSetOrderBlocks,
  type SetOrderBlock
} from '../shared/setOrderBlocks'

export function loadSetAutoOrderView(playlistUuid: string): SetAutoOrderView | null {
  const db = getLibraryDb()
  if (!db) throw new Error('SET database unavailable')
  const row = db
    .prepare(
      `SELECT mode, row_key AS rowKey, row_offset AS rowOffset,
    scroll_top AS scrollTop, scroll_left AS scrollLeft,
    harmony_mode AS harmonyMode, priority, keep_first AS keepFirst, keep_last AS keepLast
    FROM set_auto_order_views
    WHERE playlist_uuid = ?`
    )
    .get(playlistUuid) as
    | (Omit<SetAutoOrderView, 'keepFirst' | 'keepLast' | 'priority'> & {
        priority?: unknown
        keepFirst?: unknown
        keepLast?: unknown
      })
    | undefined
  if (!row) return null
  const candidate: SetAutoOrderView = {
    mode: row.mode,
    ...(isSetAutoOrderHarmonyOption(row.harmonyMode) ? { harmonyMode: row.harmonyMode } : {}),
    rowKey: row.rowKey,
    rowOffset: row.rowOffset,
    scrollTop: row.scrollTop,
    scrollLeft: row.scrollLeft,
    priority: isSetAutoOrderPriority(row.priority) ? row.priority : DEFAULT_SET_AUTO_ORDER_PRIORITY,
    keepFirst: Boolean(Number(row.keepFirst)),
    keepLast: Boolean(Number(row.keepLast))
  }
  return isSetAutoOrderView(candidate) ? candidate : null
}

export function storeSetAutoOrderView(playlistUuid: string, view: SetAutoOrderView) {
  const db = getLibraryDb()
  if (!db) throw new Error('SET database unavailable')
  const priority = isSetAutoOrderPriority(view.priority)
    ? view.priority
    : DEFAULT_SET_AUTO_ORDER_PRIORITY
  const keepFirst = view.keepFirst ? 1 : 0
  const keepLast = view.keepLast ? 1 : 0
  db.prepare(
    `INSERT INTO set_auto_order_views (playlist_uuid, mode, row_key, row_offset, scroll_top, scroll_left, priority, keep_first, keep_last, harmony_mode)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(playlist_uuid) DO UPDATE SET
    mode = excluded.mode, row_key = excluded.row_key, row_offset = excluded.row_offset,
    scroll_top = excluded.scroll_top, scroll_left = excluded.scroll_left,
    priority = excluded.priority, keep_first = excluded.keep_first, keep_last = excluded.keep_last, harmony_mode=excluded.harmony_mode`
  ).run(
    playlistUuid,
    view.mode,
    view.rowKey,
    view.rowOffset,
    view.scrollTop,
    view.scrollLeft,
    priority,
    keepFirst,
    keepLast,
    view.harmonyMode ?? null
  )
}

// 同一个 SET 中每首曲目只能归属一个块。块内的顺序由曲序决定，不依赖 SQL 返回行顺序。
export function sameSetOrderBlocks(a: readonly SetOrderBlock[], b: readonly SetOrderBlock[]) {
  const byItem = new Map<string, string>()
  for (const block of a) {
    for (const id of block.itemIds) byItem.set(id, block.id)
  }
  for (const block of b) {
    for (const id of block.itemIds) {
      if (byItem.get(id) !== block.id) return false
      byItem.delete(id)
    }
  }
  return byItem.size === 0
}

/** 保留磁盘上的原始归属用于写入前核对，读取预览时不清理已被拆散的块。 */
export function readStoredSetOrderBlocks(playlistUuid: string): SetOrderBlock[] {
  const db = getLibraryDb()
  if (!db || !playlistUuid) return []
  const rows = db
    .prepare(
      `SELECT block_id, item_id FROM set_order_blocks WHERE playlist_uuid = ? ORDER BY block_id, item_id`
    )
    .all(playlistUuid) as Array<{ block_id: string; item_id: string }>
  const grouped = new Map<string, string[]>()
  for (const row of rows) {
    const itemIds = grouped.get(String(row.block_id))
    if (itemIds) itemIds.push(String(row.item_id))
    else grouped.set(String(row.block_id), [String(row.item_id)])
  }
  return [...grouped].map(([id, itemIds]) => ({ id, itemIds }))
}

export function loadSetOrderBlocks(
  playlistUuid: string,
  options?: { persistNormalized?: boolean }
): SetOrderBlock[] {
  const stored = readStoredSetOrderBlocks(playlistUuid)
  if (!stored.length) return []
  const orderedIds = listSetItemsByPlaylist(playlistUuid, { requireComplete: true }).map(
    (item) => item.id
  )
  const normalized = normalizeSetOrderBlocks(orderedIds, stored)
  if (options?.persistNormalized !== false && !sameSetOrderBlocks(stored, normalized)) {
    storeSetOrderBlocks(playlistUuid, normalized)
  }
  return normalized
}

export function storeSetOrderBlocks(playlistUuid: string, blocks: readonly SetOrderBlock[]) {
  const db = getLibraryDb()
  if (!db) throw new Error('SET database unavailable')
  const remove = db.prepare(`DELETE FROM set_order_blocks WHERE playlist_uuid = ?`)
  const insert = db.prepare(
    `INSERT INTO set_order_blocks (playlist_uuid, block_id, item_id) VALUES (?, ?, ?)`
  )
  db.transaction(() => {
    remove.run(playlistUuid)
    for (const block of blocks) {
      const blockId = block.id.trim() || uuidV4()
      for (const itemId of block.itemIds) insert.run(playlistUuid, blockId, itemId)
    }
  }).immediate()
}

export function editSetOrderBlocks(
  playlistUuid: string,
  op: 'lock' | 'unlock',
  itemIds: readonly string[]
): SetOrderBlock[] | null {
  const orderedIds = listSetItemsByPlaylist(playlistUuid).map((item) => item.id)
  const next = applySetOrderBlockEdit(orderedIds, loadSetOrderBlocks(playlistUuid), op, itemIds)
  if (!next) return null
  storeSetOrderBlocks(playlistUuid, next)
  return loadSetOrderBlocks(playlistUuid)
}

const TABLE = 'set_items'
const IN_CLAUSE_CHUNK_SIZE = 300

export type SetItemRecord = {
  id: string
  playlistUuid: string
  filePath: string
  sortOrder: number
  originPlaylistUuid?: string | null
  originPathSnapshot?: string | null
  analysisJson?: string | null
  createdAtMs: number
}

type SetAppendItem = {
  cues?: SetItemCues
  filePath: string
  originPlaylistUuid?: string | null
  originPathSnapshot?: string | null
  analysis?: Record<string, unknown> | null
  createdAtMs?: number | null
}

function toRecord(row: unknown): SetItemRecord | null {
  if (!isSqliteRow(row) || !row.id || !row.playlist_uuid || !row.file_path) return null
  return {
    id: String(row.id),
    playlistUuid: String(row.playlist_uuid),
    filePath: String(row.file_path),
    sortOrder: Number(row.sort_order) || 0,
    originPlaylistUuid: row.origin_playlist_uuid ? String(row.origin_playlist_uuid) : null,
    originPathSnapshot: row.origin_path_snapshot ? String(row.origin_path_snapshot) : null,
    analysisJson: row.analysis_json ? String(row.analysis_json) : null,
    createdAtMs: Number(row.created_at_ms) || 0
  }
}

function stringifyAnalysisJson(analysis: unknown): string | null {
  if (!analysis || typeof analysis !== 'object' || Array.isArray(analysis)) return null
  try {
    return JSON.stringify(analysis)
  } catch {
    return null
  }
}

function resolveFilePathWhereClause(): string {
  return 'frkb_file_path_key(file_path) = frkb_file_path_key(?)'
}

function buildFilePathLookupCandidates(filePath: string): string[] {
  const normalizedPath = typeof filePath === 'string' ? filePath.trim() : ''
  if (!normalizedPath) return []

  const candidates = [
    normalizedPath,
    path.normalize(normalizedPath),
    normalizedPath.replace(/\//g, '\\'),
    normalizedPath.replace(/\\/g, '/')
  ]
  const seen = new Set<string>()
  return candidates.filter((candidate) => {
    const key = process.platform === 'win32' ? candidate.toLowerCase() : candidate
    if (!candidate || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function listSetItemsByPlaylist(
  playlistUuid: string,
  options?: { requireComplete?: boolean }
): SetItemRecord[] {
  if (!playlistUuid) return []
  const db = getLibraryDb()
  if (!db) {
    if (options?.requireComplete) throw new Error('SET database is unavailable')
    return []
  }
  try {
    const rows = db
      .prepare(
        `SELECT id, playlist_uuid, file_path, sort_order, origin_playlist_uuid, origin_path_snapshot, analysis_json, created_at_ms
         FROM ${TABLE}
         WHERE playlist_uuid = ?
         ORDER BY sort_order ASC, created_at_ms ASC, id ASC`
      )
      .all(playlistUuid)
    return rows.map(toRecord).filter(Boolean) as SetItemRecord[]
  } catch (error) {
    if (options?.requireComplete) throw error
    log.error('[sqlite] set list items failed', error)
    return []
  }
}

export function listSetItemsByIds(
  ids: string[],
  options?: { requireComplete?: boolean }
): SetItemRecord[] {
  const normalizedIds = Array.isArray(ids)
    ? ids
        .filter((id) => typeof id === 'string')
        .map((id) => id.trim())
        .filter(Boolean)
    : []
  if (normalizedIds.length === 0) return []
  const db = getLibraryDb()
  if (!db) {
    if (options?.requireComplete) throw new Error('SET database is unavailable')
    return []
  }
  try {
    const stmt = db.prepare(
      `SELECT id, playlist_uuid, file_path, sort_order, origin_playlist_uuid, origin_path_snapshot, analysis_json, created_at_ms
       FROM ${TABLE}
       WHERE id = ?`
    )
    const seen = new Set<string>()
    const result: SetItemRecord[] = []
    for (const id of normalizedIds) {
      if (seen.has(id)) continue
      seen.add(id)
      const record = toRecord(stmt.get(id))
      if (record) result.push(record)
    }
    return result
  } catch (error) {
    if (options?.requireComplete) throw error
    log.error('[sqlite] set list items by ids failed', error)
    return []
  }
}

export function appendSetItems(playlistUuid: string, items: SetAppendItem[]): SetItemRecord[] {
  const normalizedItems = Array.isArray(items)
    ? items.filter((item) => item && typeof item.filePath === 'string' && item.filePath.length > 0)
    : []
  if (!playlistUuid || normalizedItems.length === 0) return []
  const db = getLibraryDb()
  if (!db) return []
  try {
    const maxRow = db
      .prepare(`SELECT MAX(sort_order) AS max_order FROM ${TABLE} WHERE playlist_uuid = ?`)
      .get(playlistUuid)
    let currentOrder = Number(maxRow?.max_order || 0)
    const now = Date.now()
    const inserted: SetItemRecord[] = []
    const insert = db.prepare(
      `INSERT INTO ${TABLE} (id, playlist_uuid, file_path, sort_order, origin_playlist_uuid, origin_path_snapshot, analysis_json, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const tx = db.transaction(() => {
      for (const item of normalizedItems) {
        currentOrder += 1
        const id = uuidV4()
        const analysisJson = stringifyAnalysisJson(
          withSetCues(item.analysis ?? null, item.cues ?? copySetCues(item.analysis))
        )
        const createdAtMs =
          typeof item.createdAtMs === 'number' &&
          Number.isFinite(item.createdAtMs) &&
          item.createdAtMs > 0
            ? Math.floor(item.createdAtMs)
            : now
        insert.run(
          id,
          playlistUuid,
          item.filePath,
          currentOrder,
          item.originPlaylistUuid || null,
          item.originPathSnapshot || null,
          analysisJson,
          createdAtMs
        )
        inserted.push({
          id,
          playlistUuid,
          filePath: item.filePath,
          sortOrder: currentOrder,
          originPlaylistUuid: item.originPlaylistUuid || null,
          originPathSnapshot: item.originPathSnapshot || null,
          analysisJson,
          createdAtMs
        })
      }
    })
    tx()
    return inserted
  } catch (error) {
    log.error('[sqlite] set append items failed', error)
    return []
  }
}

export function removeSetItemsByPlaylist(playlistUuid: string): number {
  if (!playlistUuid) return 0
  const db = getLibraryDb()
  if (!db) return 0
  try {
    const info = db.prepare(`DELETE FROM ${TABLE} WHERE playlist_uuid = ?`).run(playlistUuid)
    return Number(info?.changes || 0)
  } catch (error) {
    log.error('[sqlite] set remove items by playlist failed', error)
    return 0
  }
}

// 在删除事务里取得真正移除的路径，避免另一次查询读取整份分析数据或误收新引用。
export function removeSetItemsReturningPaths(ids: string[]): string[] {
  if (!Array.isArray(ids)) return []
  const normalizedIds = new Set(ids.filter((id) => typeof id === 'string').map((id) => id.trim()))
  normalizedIds.delete('')
  if (!normalizedIds.size) return []
  const db = getLibraryDb()
  if (!db) throw new Error('SET database is unavailable')
  const select = db.prepare<{ playlist_uuid: string; file_path: string }>(
    `SELECT playlist_uuid, file_path FROM ${TABLE} WHERE id = ?`
  )
  const del = db.prepare(`DELETE FROM ${TABLE} WHERE id = ?`)
  return db
    .transaction(() => {
      const paths: string[] = []
      const affectedPlaylists = new Set<string>()
      for (const id of normalizedIds) {
        const row = select.get(id)
        if (!row || !del.run(id).changes) continue
        paths.push(row.file_path)
        affectedPlaylists.add(row.playlist_uuid)
      }
      for (const uuid of affectedPlaylists) normalizeSetItemOrderInTx(db, uuid)
      return paths
    })
    .immediate()
}

export function removeSetItemsByIds(ids: string[]): number {
  try {
    return removeSetItemsReturningPaths(ids).length
  } catch (error) {
    log.error('[sqlite] set remove items by ids failed', error)
    return 0
  }
}

export function updateSetItemFilePath(id: string, filePath: string): boolean {
  if (!id || !filePath) return false
  const db = getLibraryDb()
  if (!db) return false
  try {
    const info = db.prepare(`UPDATE ${TABLE} SET file_path = ? WHERE id = ?`).run(filePath, id)
    return Number(info?.changes || 0) > 0
  } catch (error) {
    log.error('[sqlite] set update item file path failed', error)
    return false
  }
}

export function updateSetItemFilePathReferences(oldFilePath: string, newFilePath: string): number {
  if (!oldFilePath || !newFilePath || oldFilePath === newFilePath) return 0
  const items = findSetItemsByFilePath(oldFilePath)
  if (items.length === 0) return 0
  let updated = 0
  const seen = new Set<string>()
  for (const item of items) {
    if (!item.id || seen.has(item.id)) continue
    seen.add(item.id)
    if (updateSetItemFilePath(item.id, newFilePath)) {
      updated++
    }
  }
  return updated
}

export function updateSetItemAnalysisSnapshot(
  id: string,
  analysis: Record<string, unknown> | null,
  expected?: string | null
): boolean {
  if (!id) return false
  const db = getLibraryDb()
  if (!db) return false
  try {
    const analysisJson = stringifyAnalysisJson(analysis)
    const info =
      expected === undefined
        ? db.prepare('UPDATE set_items SET analysis_json = ? WHERE id = ?').run(analysisJson, id)
        : db
            .prepare('UPDATE set_items SET analysis_json = ? WHERE id = ? AND analysis_json IS ?')
            .run(analysisJson, id, expected)
    return Number(info?.changes || 0) > 0
  } catch (error) {
    log.error('[sqlite] set update item analysis failed', error)
    return false
  }
}

export function reorderSetPlaylistItems(
  playlistUuid: string,
  orderedIds: string[],
  expectedIds?: readonly string[],
  view?: SetAutoOrderView
): boolean {
  return writeSetPlaylistOrder(playlistUuid, orderedIds, expectedIds, view) === 'committed'
}

type SetOrderChange = Omit<SetAutoOrderUndo, 'receiptId'>

/** 在同一个写事务中核对应用前的曲序和锁块，并一起提交曲序、锁块和浏览位置。 */
export function commitSetAutoOrder(
  playlistUuid: string,
  change: SetOrderChange,
  view?: SetAutoOrderView
) {
  return writeSetPlaylistOrder(playlistUuid, change.orderedIds, change.previousIds, view, change)
}

function writeSetPlaylistOrder(
  playlistUuid: string,
  orderedIds: string[],
  expectedIds?: readonly string[],
  view?: SetAutoOrderView,
  change?: SetOrderChange
): 'committed' | 'conflict' | 'failed' {
  const normalizedIds = Array.isArray(orderedIds)
    ? orderedIds
        .filter((id) => typeof id === 'string')
        .map((id) => String(id).trim())
        .filter(Boolean)
    : []
  if (!playlistUuid || normalizedIds.length === 0) return 'failed'
  const db = getLibraryDb()
  if (!db) return 'failed'
  try {
    const select = db.prepare<{ id: string; sort_order: number }>(
      `SELECT id, sort_order FROM ${TABLE} WHERE playlist_uuid = ? ORDER BY sort_order ASC, created_at_ms ASC, id ASC`
    )
    const update = db.prepare(`UPDATE ${TABLE} SET sort_order = ? WHERE id = ?`)
    const tx = db.transaction((): 'committed' | 'conflict' => {
      const rows = select.all(playlistUuid)
      const existingOrder = new Map(rows.map((row) => [row.id, row.sort_order]))
      const orderedSet = new Set(normalizedIds)
      if (orderedSet.size !== normalizedIds.length) return 'conflict'
      if (
        expectedIds &&
        (expectedIds.length !== rows.length ||
          normalizedIds.length !== rows.length ||
          rows.some(({ id }, index) => expectedIds[index] !== id || !orderedSet.has(id)))
      ) {
        return 'conflict'
      }
      if (
        change &&
        !sameSetOrderBlocks(readStoredSetOrderBlocks(playlistUuid), change.previousBlocks)
      ) {
        return 'conflict'
      }
      const finalIds = normalizedIds.filter((id) => existingOrder.has(id))
      for (const { id } of rows) {
        if (!orderedSet.has(id)) finalIds.push(id)
      }
      // 同一事务已覆盖所有成员并补齐序号，只写实际发生位移的行。
      finalIds.forEach((id, idx) => {
        if (existingOrder.get(id) !== idx + 1) update.run(idx + 1, id)
      })
      if (view) storeSetAutoOrderView(playlistUuid, view)
      if (change && !sameSetOrderBlocks(change.previousBlocks, change.orderedBlocks))
        storeSetOrderBlocks(playlistUuid, change.orderedBlocks)
      return 'committed'
    })
    return tx.immediate()
  } catch (error) {
    log.error('[sqlite] set reorder items failed', error)
    return 'failed'
  }
}

export function findSetItemsByFilePath(
  filePath: string,
  options?: { requireComplete?: boolean }
): SetItemRecord[] {
  const lookupCandidates = buildFilePathLookupCandidates(filePath)
  if (lookupCandidates.length === 0) return []
  const db = getLibraryDb()
  if (!db) {
    if (options?.requireComplete) throw new Error('SET database is unavailable')
    return []
  }
  try {
    const whereClause = resolveFilePathWhereClause()
    const stmt = db.prepare(
      `SELECT id, playlist_uuid, file_path, sort_order, origin_playlist_uuid, origin_path_snapshot, analysis_json, created_at_ms
       FROM ${TABLE}
       WHERE ${whereClause}
       ORDER BY sort_order ASC, created_at_ms ASC, id ASC`
    )
    const seen = new Set<string>()
    const result: SetItemRecord[] = []
    for (const candidate of lookupCandidates) {
      const rows = stmt.all(candidate)
      for (const row of rows) {
        const record = toRecord(row)
        if (!record || seen.has(record.id)) continue
        seen.add(record.id)
        result.push(record)
      }
    }
    return result
  } catch (error) {
    if (options?.requireComplete) throw error
    log.error('[sqlite] set find items by file path failed', error)
    return []
  }
}

export function findSetItemsByFilePaths(filePaths: string[]): SetItemRecord[] {
  const lookupCandidates = Array.from(
    new Set(
      (Array.isArray(filePaths) ? filePaths : [])
        .flatMap((filePath) => buildFilePathLookupCandidates(filePath))
        .map((candidate) => mainFilePathKey(candidate))
    )
  )
  if (lookupCandidates.length === 0) return []
  const db = getLibraryDb()
  if (!db) return []
  try {
    const rows: unknown[] = []
    const chunkSize = 250
    for (let offset = 0; offset < lookupCandidates.length; offset += chunkSize) {
      const chunk = lookupCandidates.slice(offset, offset + chunkSize)
      const placeholders = chunk.map(() => '?').join(', ')
      const filePathExpression = 'frkb_file_path_key(file_path)'
      rows.push(
        ...db
          .prepare(
            `SELECT id, playlist_uuid, file_path, sort_order, origin_playlist_uuid, origin_path_snapshot, analysis_json, created_at_ms
             FROM ${TABLE}
             WHERE ${filePathExpression} IN (${placeholders})`
          )
          .all(...chunk)
      )
    }
    const seen = new Set<string>()
    return rows
      .map(toRecord)
      .filter((record): record is SetItemRecord => {
        if (!record || seen.has(record.id)) return false
        seen.add(record.id)
        return true
      })
      .sort(
        (left, right) =>
          left.sortOrder - right.sortOrder ||
          left.createdAtMs - right.createdAtMs ||
          left.id.localeCompare(right.id)
      )
  } catch (error) {
    log.error('[sqlite] set find items by file paths failed', error)
    return []
  }
}

export function countSetItemsByPlaylist(playlistUuid: string): number {
  if (!playlistUuid) return 0
  const db = getLibraryDb()
  if (!db) return 0
  try {
    const row = db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${TABLE} WHERE playlist_uuid = ?`)
      .get(playlistUuid) as { cnt: number } | undefined
    return Number(row?.cnt || 0)
  } catch (error) {
    log.error('[sqlite] set count items failed', error)
    return 0
  }
}

/** 一次查出多个 set 歌单的条目数，避免逐个歌单往返 */
export function countSetItemsByPlaylists(playlistUuids: string[]): Record<string, number> {
  const result: Record<string, number> = {}
  const uuids = [...new Set(playlistUuids.filter((uuid) => !!uuid))]
  if (!uuids.length) return result
  for (const uuid of uuids) result[uuid] = 0
  const db = getLibraryDb()
  if (!db) return result
  try {
    for (let index = 0; index < uuids.length; index += IN_CLAUSE_CHUNK_SIZE) {
      const chunk = uuids.slice(index, index + IN_CLAUSE_CHUNK_SIZE)
      const placeholders = chunk.map(() => '?').join(',')
      const rows = db
        .prepare(
          `SELECT playlist_uuid, COUNT(*) AS cnt FROM ${TABLE} WHERE playlist_uuid IN (${placeholders}) GROUP BY playlist_uuid`
        )
        .all(...chunk)
      for (const row of rows) {
        if (!isSqliteRow(row) || !row.playlist_uuid) continue
        result[String(row.playlist_uuid)] = Number(row.cnt) || 0
      }
    }
    return result
  } catch (error) {
    log.error('[sqlite] set count items batch failed', error)
    return result
  }
}

function normalizeSetItemOrderInTx(db: SqliteDatabase, playlistUuid: string): void {
  const rows = db
    .prepare<{ id: string; sort_order: number }>(
      `SELECT id, sort_order FROM ${TABLE} WHERE playlist_uuid = ? ORDER BY sort_order ASC, created_at_ms ASC, id ASC`
    )
    .all(playlistUuid)
  if (!rows || rows.length === 0) return
  const update = db.prepare(`UPDATE ${TABLE} SET sort_order = ? WHERE id = ?`)
  rows.forEach((row, idx) => {
    if (row.sort_order !== idx + 1) update.run(idx + 1, row.id)
  })
}

export function normalizeSetItemOrder(playlistUuid: string): void {
  if (!playlistUuid) return
  const db = getLibraryDb()
  if (!db) return
  try {
    const tx = db.transaction(() => {
      normalizeSetItemOrderInTx(db, playlistUuid)
    })
    tx()
  } catch (error) {
    log.error('[sqlite] set normalize order failed', error)
  }
}
