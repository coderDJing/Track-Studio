import { randomUUID } from 'node:crypto'
import type { SqliteDatabase } from '../libraryDb'
import type { PlaylistImportBatch } from '../../shared/playlistImportBatch'
import path from 'node:path'
import { normalizedSongCachePathSql } from '../libraryCacheDb/songCachePathSql'

const memberMatches = `playlist_uuid = ? AND ${normalizedSongCachePathSql('relative_path')} = ${normalizedSongCachePathSql('?')}`

export function ensurePlaylistImportSchema(db: SqliteDatabase) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS playlist_import_batches (
      id TEXT PRIMARY KEY, playlist_uuid TEXT NOT NULL, started_at INTEGER NOT NULL, imported INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_import_batches_playlist ON playlist_import_batches(playlist_uuid, started_at DESC);
    CREATE TABLE IF NOT EXISTS playlist_import_members (
      playlist_uuid TEXT NOT NULL, relative_path TEXT NOT NULL,
      batch_id TEXT NOT NULL REFERENCES playlist_import_batches(id) ON DELETE CASCADE,
      PRIMARY KEY (playlist_uuid, relative_path)
    );
    CREATE INDEX IF NOT EXISTS idx_import_member_batch ON playlist_import_members(batch_id);
  `)
}

const removeMember = (db: SqliteDatabase) =>
  db.prepare(`DELETE FROM playlist_import_members WHERE ${memberMatches}`)

export function insertImportBatch(
  db: SqliteDatabase,
  playlist: string,
  names: string[],
  startedAt: number
) {
  if (!names.length) return
  const id = randomUUID()
  db.transaction(() => {
    db.prepare('INSERT INTO playlist_import_batches VALUES (?, ?, ?, ?)').run(
      id,
      playlist,
      startedAt,
      names.length
    )
    const remove = removeMember(db)
    const add = db.prepare('INSERT INTO playlist_import_members VALUES (?, ?, ?)')
    for (const name of names) {
      remove.run(playlist, name)
      add.run(playlist, name, id)
    }
  })()
}

export function readImportMemberBatch(db: SqliteDatabase, playlist: string, name: string) {
  const row = db
    .prepare(`SELECT batch_id FROM playlist_import_members WHERE ${memberMatches}`)
    .get(playlist, name) as { batch_id: string } | undefined
  return row?.batch_id
}

export function restoreImportMember(
  db: SqliteDatabase,
  playlist: string,
  name: string,
  batch: string
) {
  db.prepare(
    `INSERT OR IGNORE INTO playlist_import_members (playlist_uuid, relative_path, batch_id)
     SELECT playlist_uuid, ?, id FROM playlist_import_batches WHERE id = ? AND playlist_uuid = ?`
  ).run(name, batch, playlist)
}

// Both names are relative to the same playlist. A move to a different playlist removes membership.
export function moveImportMember(db: SqliteDatabase, playlist: string, from: string, to?: string) {
  if (to === undefined) {
    removeMember(db).run(playlist, from)
    return
  }
  const batch = readImportMemberBatch(db, playlist, from)
  if (!batch) return
  const remove = removeMember(db)
  remove.run(playlist, from)
  remove.run(playlist, to)
  db.prepare('INSERT INTO playlist_import_members VALUES (?, ?, ?)').run(playlist, to, batch)
}

export function readImportBatches(
  db: SqliteDatabase,
  playlist: string,
  root: string
): PlaylistImportBatch[] {
  const rows = db
    .prepare(
      `SELECT b.id, b.started_at, b.imported, m.relative_path
    FROM playlist_import_batches b LEFT JOIN playlist_import_members m ON m.batch_id=b.id
    WHERE b.playlist_uuid=? ORDER BY b.started_at DESC,b.rowid DESC`
    )
    .all(playlist) as {
    id: string
    started_at: number
    imported: number
    relative_path: string | null
  }[]
  const batches = new Map<string, PlaylistImportBatch>()
  for (const row of rows) {
    let batch = batches.get(row.id)
    if (!batch) {
      batch = { id: row.id, startedAt: row.started_at, imported: row.imported, filePaths: [] }
      batches.set(row.id, batch)
    }
    if (row.relative_path) batch.filePaths.push(path.join(root, row.relative_path))
  }
  return [...batches.values()]
}
