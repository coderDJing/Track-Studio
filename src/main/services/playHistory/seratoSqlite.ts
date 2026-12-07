import Database from 'better-sqlite3'
import {
  dateFromUnixSeconds,
  fileNameFromPath,
  normalizeHistoryBpm,
  type ParsedHistorySession,
  type PlayHistoryTrack
} from '../../../shared/playHistory'

type QueryDatabase = Pick<InstanceType<typeof Database>, 'prepare'>

type SessionRow = {
  id: number
  start_time: number | null
  name: string | null
}

type EntryRow = {
  id: number
  session_id: number
  name: string | null
  artist: string | null
  album: string | null
  genre: string | null
  key: string | null
  bpm: number | null
  length_sec: number | null
  length_ms: number | null
  portable_id: string | null
  file_name: string | null
  start_time: number | null
  database_uri: string | null
}

const tableNames = (database: QueryDatabase) =>
  new Set(
    (
      database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
        name: string
      }>
    ).map((row) => row.name)
  )

const columnNames = (database: QueryDatabase, table: string) =>
  new Set(
    (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (row) => row.name
    )
  )

const volumeRootFromUri = (uri: string) => {
  const normalized = uri.replaceAll('\\', '/')
  const lower = normalized.toLowerCase()
  if (lower.endsWith('/_serato_/library/location.sqlite')) {
    return normalized.slice(0, -'/_Serato_/Library/location.sqlite'.length)
  }
  if (lower.endsWith('/root.sqlite')) return ''
  return ''
}

const resolveEntryPath = (row: EntryRow) => {
  const portable = String(row.portable_id || '').trim()
  const fileName = String(row.file_name || '').trim() || fileNameFromPath(portable)
  if (!portable) return { filePath: '', fileName }
  if (/^[A-Za-z]:[\\/]/.test(portable) || portable.startsWith('/')) {
    return { filePath: portable, fileName: fileName || fileNameFromPath(portable) }
  }
  const root = volumeRootFromUri(String(row.database_uri || ''))
  if (!root) return { filePath: portable, fileName }
  const separator = root.includes('\\') ? '\\' : '/'
  return {
    filePath: `${root.replace(/[\\/]+$/, '')}${separator}${portable.replace(/^[/\\]+/, '')}`,
    fileName: fileName || fileNameFromPath(portable)
  }
}

const durationSec = (row: EntryRow) => {
  if (Number(row.length_ms) > 0) return Number(row.length_ms) / 1000
  if (Number(row.length_sec) > 0) return Number(row.length_sec)
  return 0
}

/**
 * 读取 Serato DJ 4 及之后的 master.sqlite。
 * 没有 history_session / history_entry 时返回 available: false，避免把空结果说成「没有演出」。
 */
export const readSeratoSqliteHistory = (
  database: QueryDatabase
): { available: boolean; sessions: ParsedHistorySession[] } => {
  const tables = tableNames(database)
  if (!tables.has('history_session') || !tables.has('history_entry')) {
    return { available: false, sessions: [] }
  }
  const sessionColumns = columnNames(database, 'history_session')
  const entryColumns = columnNames(database, 'history_entry')
  if (
    !sessionColumns.has('id') ||
    !sessionColumns.has('start_time') ||
    !entryColumns.has('session_id') ||
    !entryColumns.has('start_time') ||
    !entryColumns.has('name') ||
    !entryColumns.has('artist')
  ) {
    return { available: false, sessions: [] }
  }

  const sessionName = sessionColumns.has('name') ? 'name' : "'' AS name"
  const sessions = database
    .prepare(
      `SELECT id, start_time, ${sessionName} FROM history_session ORDER BY start_time DESC, id DESC`
    )
    .all() as SessionRow[]

  const optional = (column: string) =>
    entryColumns.has(column) ? `history_entry."${column}" AS "${column}"` : `NULL AS "${column}"`
  const joinConnection =
    tables.has('connection') && entryColumns.has('location_id')
      ? 'LEFT JOIN connection c ON c.location_id = history_entry.location_id'
      : ''
  const uriColumn = joinConnection ? 'c.database_uri AS database_uri' : 'NULL AS database_uri'
  const entries = database
    .prepare(
      `
      SELECT history_entry.id AS id, history_entry.session_id AS session_id,
        history_entry.name AS name, history_entry.artist AS artist,
        ${optional('album')}, ${optional('genre')}, ${optional('key')}, ${optional('bpm')},
        ${optional('length_sec')}, ${optional('length_ms')},
        ${optional('portable_id')}, ${optional('file_name')},
        history_entry.start_time AS start_time,
        ${uriColumn}
      FROM history_entry
      ${joinConnection}
      ORDER BY history_entry.session_id, history_entry.start_time, history_entry.id
    `
    )
    .all() as EntryRow[]

  const bySession = new Map<number, EntryRow[]>()
  for (const entry of entries) {
    const list = bySession.get(entry.session_id) || []
    list.push(entry)
    bySession.set(entry.session_id, list)
  }

  return {
    available: true,
    sessions: sessions.map((session) => ({
      sessionId: `sqlite:${session.id}`,
      name: String(session.name || '').trim(),
      playedOn: dateFromUnixSeconds(session.start_time),
      tracks: (bySession.get(session.id) || []).map((entry, index): PlayHistoryTrack => {
        const path = resolveEntryPath(entry)
        const bpm = normalizeHistoryBpm(entry.bpm)
        const key = String(entry.key || '').trim()
        return {
          position: index + 1,
          title: String(entry.name || '').trim(),
          artist: String(entry.artist || '').trim(),
          album: String(entry.album || '').trim(),
          genre: String(entry.genre || '').trim(),
          filePath: path.filePath,
          fileName: path.fileName,
          durationSec: durationSec(entry),
          ...(bpm !== undefined ? { bpm } : {}),
          ...(key ? { key } : {})
        }
      })
    }))
  }
}

export const openSeratoHistoryDatabase = (databasePath: string) =>
  new Database(databasePath, { readonly: true, fileMustExist: true })
