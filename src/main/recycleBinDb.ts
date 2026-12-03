import { mainFilePathKey } from './filePathComparison'
import { normalizedSongCachePathSql } from './libraryCacheDb/songCachePathSql'
import { getLibraryDb, isSqliteRow, type SqliteDatabase } from './libraryDb'
import { log } from './log'
import { runTracedSync } from './services/mainProcessActivityTraceState'

export type RecycleBinRecord = {
  filePath: string
  deletedAtMs: number
  originalPlaylistPath?: string | null
  originalPlaylistUuid?: string | null
  originalFileName?: string | null
  sourceType?: string | null
  fileId?: string | null
  contentSha256?: string | null
  contentSize?: number | null
}

const TABLE = 'recycle_bin_records'

const SELECT_COLUMNS = `file_path, deleted_at_ms, original_playlist_path, original_file_name, source_type, file_id, content_sha256, content_size, original_playlist_uuid`

const isAbsoluteOnAnySupportedPlatform = (value: string): boolean => {
  const normalized = String(value || '').trim()
  return /^(?:[a-zA-Z]:[\\/]|[\\/]{2})/.test(normalized) || normalized.startsWith('/')
}

export const normalizeRecycleBinStoredPath = (value: string): string => {
  const normalized = String(value || '').trim()
  if (!normalized || isAbsoluteOnAnySupportedPlatform(normalized)) return normalized
  return normalized.replace(/\\/g, '/')
}

export const normalizeRecycleBinRecordPathKey = mainFilePathKey

const pathLookupClause = () =>
  `${normalizedSongCachePathSql('file_path')} = ${normalizedSongCachePathSql('?')}`

function normalizeRecord(row: unknown): RecycleBinRecord | null {
  if (!isSqliteRow(row) || !row.file_path) return null
  const deletedAtMs = Number(row.deleted_at_ms)
  if (!Number.isFinite(deletedAtMs)) return null
  const contentSize = Number(row.content_size)
  return {
    filePath: normalizeRecycleBinStoredPath(String(row.file_path)),
    deletedAtMs,
    originalPlaylistPath: row.original_playlist_path
      ? normalizeRecycleBinStoredPath(String(row.original_playlist_path))
      : null,
    originalPlaylistUuid: row.original_playlist_uuid ? String(row.original_playlist_uuid) : null,
    originalFileName: row.original_file_name ? String(row.original_file_name) : null,
    sourceType: row.source_type ? String(row.source_type) : null,
    fileId: row.file_id ? String(row.file_id) : null,
    contentSha256: row.content_sha256 ? String(row.content_sha256) : null,
    contentSize: Number.isFinite(contentSize) && contentSize > 0 ? contentSize : null
  }
}

export function listRecycleBinRecords(): RecycleBinRecord[] {
  const db = getLibraryDb()
  if (!db) return []
  try {
    const rows = db.prepare(`SELECT ${SELECT_COLUMNS} FROM ${TABLE}`).all()
    const byPath = new Map<string, RecycleBinRecord>()
    for (const row of rows || []) {
      const record = normalizeRecord(row)
      if (!record) continue
      const key = normalizeRecycleBinRecordPathKey(record.filePath)
      const previous = byPath.get(key)
      if (!previous || record.deletedAtMs > previous.deletedAtMs) byPath.set(key, record)
    }
    return Array.from(byPath.values())
  } catch (error) {
    log.error('[sqlite] recycle bin list failed', error)
    return []
  }
}

function readRecycleBinRecord(db: SqliteDatabase, filePath: string): RecycleBinRecord | null {
  if (!filePath.trim()) return null
  const row = db
    .prepare(
      `SELECT ${SELECT_COLUMNS} FROM ${TABLE} WHERE ${pathLookupClause()} ORDER BY deleted_at_ms DESC LIMIT 1`
    )
    .get(filePath)
  return normalizeRecord(row)
}

export function getRecycleBinRecord(filePath: string): RecycleBinRecord | null {
  const db = getLibraryDb()
  if (!db || !filePath) return null
  try {
    return readRecycleBinRecord(db, filePath)
  } catch (error) {
    log.error('[sqlite] recycle bin get failed', error)
    return null
  }
}

export function getRecycleBinRecordByFileId(fileId: string): RecycleBinRecord | null {
  const db = getLibraryDb()
  const normalized = String(fileId || '').trim()
  if (!db || !normalized) return null
  try {
    const row = db
      .prepare(
        `SELECT ${SELECT_COLUMNS} FROM ${TABLE} WHERE file_id = ? ORDER BY deleted_at_ms DESC LIMIT 1`
      )
      .get(normalized)
    return normalizeRecord(row)
  } catch (error) {
    log.error('[sqlite] recycle bin get by fileId failed', error)
    return null
  }
}

const buildCanonicalRecord = (record: RecycleBinRecord): RecycleBinRecord | null => {
  if (!record?.filePath) return null
  const canonicalRecord: RecycleBinRecord = {
    ...record,
    filePath: normalizeRecycleBinStoredPath(record.filePath),
    originalPlaylistPath: record.originalPlaylistPath
      ? normalizeRecycleBinStoredPath(record.originalPlaylistPath)
      : null
  }
  return canonicalRecord.filePath ? canonicalRecord : null
}

const INSERT_SQL = `INSERT INTO ${TABLE} (
         file_path, deleted_at_ms, original_playlist_path, original_file_name, source_type,
         file_id, content_sha256, content_size, original_playlist_uuid
       )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(file_path) DO UPDATE SET
          deleted_at_ms = excluded.deleted_at_ms,
          original_playlist_path = excluded.original_playlist_path,
          original_playlist_uuid = excluded.original_playlist_uuid,
          original_file_name = excluded.original_file_name,
          source_type = excluded.source_type,
          file_id = COALESCE(excluded.file_id, ${TABLE}.file_id),
          content_sha256 = COALESCE(excluded.content_sha256, ${TABLE}.content_sha256),
          content_size = COALESCE(excluded.content_size, ${TABLE}.content_size)`

const writeRecycleBinRecord = (db: SqliteDatabase, canonicalRecord: RecycleBinRecord) => {
  const existing = readRecycleBinRecord(db, canonicalRecord.filePath)
  if (existing && existing.deletedAtMs > canonicalRecord.deletedAtMs) return false
  db.prepare(`DELETE FROM ${TABLE} WHERE ${pathLookupClause()}`).run(canonicalRecord.filePath)
  db.prepare(INSERT_SQL).run(
    canonicalRecord.filePath,
    canonicalRecord.deletedAtMs,
    canonicalRecord.originalPlaylistPath ?? null,
    canonicalRecord.originalFileName ?? null,
    canonicalRecord.sourceType ?? null,
    canonicalRecord.fileId || existing?.fileId || null,
    canonicalRecord.contentSha256 || existing?.contentSha256 || null,
    canonicalRecord.contentSize ?? existing?.contentSize ?? null,
    canonicalRecord.originalPlaylistUuid ?? null
  )
  return true
}

export function upsertRecycleBinRecord(record: RecycleBinRecord): boolean {
  const db = getLibraryDb()
  if (!db) return false
  try {
    const canonicalRecord = buildCanonicalRecord(record)
    if (!canonicalRecord) return false
    const write = db.transaction(() => writeRecycleBinRecord(db, canonicalRecord))
    return runTracedSync('sqlite:recycle-bin-record-upsert', () => write())
  } catch (error) {
    log.error('[sqlite] recycle bin upsert failed', error)
    return false
  }
}

/**
 * 批量写入回收站记录。
 *
 * `upsertRecycleBinRecord` 每条自带一个 `db.transaction()`，等于每首歌一次独立提交；而
 * better-sqlite3 是同步驱动，成批删歌时这些逐条提交会连续占住 Electron 主进程。这里把整批
 * 收进一个事务，只留一次提交；若整体失败则回退到逐条写入，避免一条坏记录连累整批。
 */
export function upsertRecycleBinRecords(records: RecycleBinRecord[]): number {
  const db = getLibraryDb()
  if (!db) return 0
  const list = (Array.isArray(records) ? records : [])
    .map((record) => buildCanonicalRecord(record))
    .filter((record): record is RecycleBinRecord => !!record)
  if (list.length === 0) return 0

  try {
    return runTracedSync('sqlite:recycle-bin-record-batch-upsert', () => {
      const write = db.transaction(() => {
        let written = 0
        for (const record of list) {
          if (writeRecycleBinRecord(db, record)) written++
        }
        return written
      })
      return write()
    })
  } catch (error) {
    log.error('[sqlite] recycle bin batch upsert failed, falling back to per-record', error)
    let written = 0
    for (const record of list) {
      if (upsertRecycleBinRecord(record)) written += 1
    }
    return written
  }
}

export function deleteRecycleBinRecord(filePath: string, expectedDeletedAtMs?: number): boolean {
  const db = getLibraryDb()
  if (!db || !filePath) return false
  try {
    if (!filePath.trim()) return false
    if (expectedDeletedAtMs === undefined) {
      db.prepare(`DELETE FROM ${TABLE} WHERE ${pathLookupClause()}`).run(filePath)
      return true
    }
    return (
      db
        .prepare(`DELETE FROM ${TABLE} WHERE ${pathLookupClause()} AND deleted_at_ms = ?`)
        .run(filePath, expectedDeletedAtMs).changes > 0
    )
  } catch (error) {
    log.error('[sqlite] recycle bin delete failed', error)
    return false
  }
}

type RecycleBinRecordVersion = Pick<RecycleBinRecord, 'filePath' | 'deletedAtMs'>

export function deleteRecycleBinRecords(
  filePaths: Array<string | RecycleBinRecordVersion>
): number {
  const db = getLibraryDb()
  if (!db || !Array.isArray(filePaths) || filePaths.length === 0) return 0
  try {
    let deleted = 0
    const run = db.transaction((items: Array<string | RecycleBinRecordVersion>) => {
      const remove = db.prepare(`DELETE FROM ${TABLE} WHERE ${pathLookupClause()}`)
      const removeVersion = db.prepare(
        `DELETE FROM ${TABLE} WHERE ${pathLookupClause()} AND deleted_at_ms = ?`
      )
      for (const item of items) {
        const filePath = typeof item === 'string' ? item : item.filePath
        if (!filePath?.trim()) continue
        const result =
          typeof item === 'string'
            ? remove.run(filePath)
            : removeVersion.run(filePath, item.deletedAtMs)
        deleted += Number(result.changes || 0)
      }
    })
    run(filePaths)
    return deleted
  } catch (error) {
    log.error('[sqlite] recycle bin bulk delete failed', error)
    return 0
  }
}
