import { addEngineSmartlists } from './engineSmartlists'
import { DatabaseSync } from 'node:sqlite'
import { engineDatabaseError } from '../../../shared/engineDatabaseError'
import {
  assertEngineIdentity,
  assertEngineUnchanged,
  performanceTable,
  readEngineInfo,
  requireEngineTable,
  type EngineInfo
} from '../engineDj/schema'
import { statSync } from 'node:fs'
import path from 'node:path'
import type {
  ExternalLibraryPlaylist,
  ExternalLibrarySnapshot,
  ExternalLibraryTrack
} from '../../../shared/externalLibrary'
import {
  mapEngineDjRatingToTrackRating,
  toOptionalTrackRating
} from '../../../shared/trackAttributes'
import { mainFilePathKey } from '../../filePathComparison'
import { decodeEnginePerformance, decodeEngineOverview } from './enginePerformance'

export const engineKeys = [
  'C',
  'Am',
  'G',
  'Em',
  'D',
  'Bm',
  'A',
  'F#m',
  'E',
  'C#m',
  'B',
  'G#m',
  'F#',
  'Ebm',
  'Db',
  'Bbm',
  'Ab',
  'Fm',
  'Eb',
  'Cm',
  'Bb',
  'Gm',
  'F',
  'Dm'
]
export const engineRoot = (database: string) => path.dirname(path.dirname(database))

export function withEngineDb<T>(
  source: string,
  write: boolean,
  task: (db: DatabaseSync, info: EngineInfo) => T
): T {
  if (!statSync(source).isFile()) throw new Error('找不到 Engine DJ 数据库。')
  const db = new DatabaseSync(source, { readOnly: !write })
  let version = '未知'
  try {
    db.exec(
      'PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1500; PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON'
    )
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    const info = readEngineInfo(db)
    version = info.version
    assertEngineIdentity(info, write)
    if (write) {
      requireEngineTable(db, 'Playlist', ['title', 'parentListId', 'nextListId', 'lastEditTime'])
      requireEngineTable(db, 'PlaylistEntity', [
        'listId',
        'databaseUuid',
        'trackId',
        'nextEntityId'
      ])
      requireEngineTable(db, 'Track', ['path', 'originDatabaseUuid', 'originTrackId'])
    }
    const result = task(db, info)
    if (write) assertEngineUnchanged(db, info)
    db.exec('COMMIT')
    return result
  } catch (error) {
    throw engineDatabaseError(error, path.basename(source), version)
  } finally {
    db.close()
  }
}

export function orderedEngineRows<T extends { id: number; next: number }>(rows: T[]): T[] {
  const byNext = new Map(rows.map((row) => [row.next, row]))
  const ordered: T[] = []
  let next = 0
  while (byNext.has(next)) {
    const row = byNext.get(next)!
    ordered.push(row)
    byNext.delete(next)
    next = row.id
  }
  if (ordered.length !== rows.length) throw new Error('Engine DJ 歌单顺序已损坏。')
  return ordered.reverse()
}

type PlaylistRow = { id: number; next: number; title: string; parent: number }
export function enginePlaylists(db: DatabaseSync) {
  return db
    .prepare('SELECT id,title,parentListId AS parent,nextListId AS next FROM Playlist')
    .all() as PlaylistRow[]
}
type Entity = { id: number; next: number; localId: number | null; listId: number }
export function engineEntities(db: DatabaseSync, listId?: number): Entity[] {
  const sql = `SELECT e.id,e.listId,e.nextEntityId AS next, CASE WHEN e.databaseUuid=i.uuid THEN e.trackId ELSE t.id END AS localId
    FROM PlaylistEntity e CROSS JOIN Information i LEFT JOIN Track t ON t.originDatabaseUuid=e.databaseUuid AND t.originTrackId=e.trackId`
  return (
    listId === undefined ? db.prepare(sql).all() : db.prepare(sql + ' WHERE e.listId=?').all(listId)
  ) as Entity[]
}

const groupBy = <T>(rows: T[], key: (row: T) => number) => {
  const groups = new Map<number, T[]>()
  for (const row of rows) {
    const id = key(row)
    const group = groups.get(id)
    if (group) group.push(row)
    else groups.set(id, [row])
  }
  return groups
}

export const readEngineDesktop = async (source: string): Promise<ExternalLibrarySnapshot> =>
  withEngineDb(source, false, (db) => {
    const rootPath = engineRoot(source)
    const trackColumns = new Set(
      (db.prepare('PRAGMA table_info(Track)').all() as Array<{ name?: unknown }>).map((col) =>
        String(col.name || '')
      )
    )
    const ratingExpr = trackColumns.has('rating') ? 't.rating' : '0 AS rating'
    const tracks: ExternalLibraryTrack[] = []
    for (const row of db
      .prepare(
        `SELECT t.id,t.path,t.title,t.artist,t.album,t.genre,t.label,t.comment,t.key,t.bpm,t.bpmAnalyzed,t.length,t.bitrate,${ratingExpr},t.year,t.dateAdded,t.fileType,t.isAvailable,a.hash FROM Track t LEFT JOIN AlbumArt a ON a.id=t.albumArtId ORDER BY t.id`
      )
      .iterate()) {
      if (typeof row.path !== 'string' || !row.path || /^\w+:\/\//.test(row.path)) continue
      const mappedRating = toOptionalTrackRating(mapEngineDjRatingToTrackRating(row.rating))
      tracks.push({
        id: String(row.id),
        filePath: path.resolve(rootPath, row.path),
        title: String(row.title || ''),
        artist: String(row.artist || ''),
        album: String(row.album || ''),
        genre: String(row.genre || ''),
        label: String(row.label || ''),
        comment: String(row.comment || ''),
        ...(mappedRating ? { rating: mappedRating } : {}),
        coverPath:
          row.hash instanceof Uint8Array && row.hash.length === 20
            ? path.join(rootPath, 'Artwork', Buffer.from(row.hash).toString('base64url') + '.jpg')
            : undefined,
        key: typeof row.key === 'number' ? engineKeys[row.key] : undefined,
        bpm: Number(row.bpmAnalyzed) || Number(row.bpm) || undefined,
        durationSec: Number(row.length) || undefined,
        bitrate: Number(row.bitrate) || undefined,
        year: Number(row.year) || undefined,
        fileFormat: String(row.fileType || ''),
        dateAdded:
          Number(row.dateAdded) > 0 && Number(row.dateAdded) < 1e11
            ? new Date(Number(row.dateAdded) * 1000).toISOString()
            : undefined,
        missing: row.isAvailable === 0,
        cues: []
      })
    }
    const playlists: ExternalLibraryPlaylist[] = []
    const entities = groupBy(engineEntities(db), (r) => r.listId)
    for (const [parent, rows] of groupBy(enginePlaylists(db), (r) => r.parent)) {
      orderedEngineRows(rows).forEach((row, order) =>
        playlists.push({
          id: String(row.id),
          parentId: parent ? String(parent) : null,
          name: row.title,
          isFolder: false,
          order,
          trackIds: orderedEngineRows(entities.get(row.id) || []).map((r) => String(r.localId))
        })
      )
    }
    const warnings: string[] = []
    addEngineSmartlists(db, playlists, warnings)
    return { kind: 'engineDj', libraryPath: source, rootPath, tracks, playlists, warnings }
  })

export function enginePerformanceTable(db: DatabaseSync) {
  const table = performanceTable(db)
  if (!table) throw new Error('找不到 Engine DJ 分析数据表')
  return { table, key: table === 'Track' ? 'id' : 'trackId' }
}

export function hydrateEngineTracks(source: string, tracks: ExternalLibraryTrack[]) {
  return withEngineDb(source, false, (db) => {
    const { table, key } = enginePerformanceTable(db)
    const select = db.prepare(
      `SELECT trackData,beatData,quickCues,loops FROM ${table} WHERE ${key}=?`
    )
    return tracks.map((track) => {
      const row = select.get(Number(track.id))
      try {
        return { ...track, ...decodeEnginePerformance(row) }
      } catch (error) {
        console.error('[engine-dj] Invalid performance data', track.id, error)
        return track
      }
    })
  })
}

export function loadEngineOverviews(snapshot: ExternalLibrarySnapshot, paths: string[]) {
  const byPath = new Map(snapshot.tracks.map((t) => [mainFilePathKey(t.filePath), t]))
  return withEngineDb(snapshot.libraryPath, false, (db) => {
    const { table, key } = enginePerformanceTable(db)
    const query = db.prepare(`SELECT overviewWaveFormData FROM ${table} WHERE ${key}=?`)
    return paths.map((filePath) => {
      const track = byPath.get(mainFilePathKey(filePath))
      const blob = track ? query.get(Number(track.id))?.overviewWaveFormData : undefined
      try {
        return { filePath, data: decodeEngineOverview(blob, track?.durationSec || 0) }
      } catch (error) {
        console.error('[engine-dj] Invalid overview', track?.id, error)
        return { filePath, data: null }
      }
    })
  })
}
