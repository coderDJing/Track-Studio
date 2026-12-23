import path from 'node:path'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { engineDatabasePath, inside, readLibrary } from './database'
import type { IPioneerPlaylistTrack, IPioneerPlaylistTreeNode } from '../../../types/globals'

import { addPioneerHistoryToTree } from '../pioneerDeviceLibrary/historyTree'
import { getPioneerHistoryId } from '../../../shared/pioneerUsbHistory'
import {
  mapEngineDjRatingToTrackRating,
  toOptionalTrackRating
} from '../../../shared/trackAttributes'
import { ENGINE_KEYS, readPerformance } from './performance'
import { performanceTable } from './schema'

const ALL_TRACKS = Number.MAX_SAFE_INTEGER
const TRACK_COLUMNS =
  't.id AS trackId, t.title, t.filename, t.path, t.length, t.artist, t.album, t.label, t.genre, t.comment, t.bitrate, t.bpmAnalyzed, t.bpm, t.year, t.key'

type LinkedRow = { id: number; next: number }

export function ordered<T extends LinkedRow>(rows: T[]): T[] {
  const before = new Map(rows.map((row) => [row.next, row]))
  const result: T[] = []
  let next = 0
  while (before.has(next)) {
    const row = before.get(next)!
    before.delete(next)
    result.push(row)
    next = row.id
  }
  if (result.length !== rows.length) throw new Error('Engine DJ 歌单顺序记录不完整')
  return result.reverse()
}

export function readEngineTree(root: string) {
  return readLibrary(root, (db) => {
    const rows = db
      .prepare('SELECT id, parentListId AS parent, title, nextListId AS next FROM Playlist')
      .all() as Array<LinkedRow & { parent: number; title: string }>
    const populated = new Set(
      db
        .prepare('SELECT DISTINCT listId FROM PlaylistEntity')
        .all()
        .map((row) => Number(row.listId))
    )
    const siblings = new Map<number, typeof rows>()
    for (const row of rows) {
      const group = siblings.get(row.parent)
      if (group) group.push(row)
      else siblings.set(row.parent, [row])
    }
    let visited = 0
    function level(parent: number, parentId: number): IPioneerPlaylistTreeNode[] {
      return ordered(siblings.get(parent) || []).map((row, order) => {
        visited++
        const node = {
          id: row.id,
          parentId,
          name: row.title,
          order,
          sortOrder: order,
          isFolder: false
        }
        if (!siblings.has(row.id)) return node
        // An Engine playlist may hold both its own tracks and child playlists.
        const folderId = -row.id
        const children = level(row.id, folderId)
        if (populated.has(row.id)) children.unshift({ ...node, parentId: folderId })
        return { ...node, id: folderId, isFolder: true, children }
      })
    }
    const playlists = level(0, 0)
    if (visited !== rows.length) throw new Error('Engine DJ 歌单层级记录不完整')
    const treeNodes: IPioneerPlaylistTreeNode[] = [
      {
        id: ALL_TRACKS,
        name: 'All Tracks',
        isAllTracks: true,
        isFolder: false,
        parentId: 0,
        order: 0,
        sortOrder: 0
      },
      ...playlists
    ]
    return {
      treeNodes: existsSync(engineDatabasePath(root, 'hm.db'))
        ? addPioneerHistoryToTree(
            treeNodes,
            readLibrary(
              root,
              (history) =>
                history
                  .prepare(
                    'SELECT id,title FROM Historylist WHERE coalesce(isDeleted,0)=0 ORDER BY startTime DESC,id DESC'
                  )
                  .all()
                  .map((row) => ({ id: Number(row.id), name: String(row.title || '') })),
              'hm.db'
            )
          )
        : treeNodes,
      drivePath: root,
      libraryType: 'engineLibrary',
      databasePath: engineDatabasePath(root)
    }
  })
}

export function resolveAudio(root: string, storedPath: string) {
  const unavailable = { filePath: '', fileMissing: true }
  const relative = storedPath.replace(/\\/g, '/')
  if (!relative || relative.includes('\0') || relative.includes(':') || relative.startsWith('/'))
    return unavailable
  const file = path.resolve(root, 'Engine Library', relative)
  if (!inside(root, file)) return unavailable
  try {
    const resolved = realpathSync(file)
    return inside(root, resolved) && statSync(resolved).isFile()
      ? { filePath: resolved, fileMissing: false }
      : unavailable
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return unavailable
    // Keep a missing track recheckable when the file is restored to its original folder.
    try {
      const parent = realpathSync(path.dirname(file))
      if (parent === root || inside(root, parent)) return { filePath: file, fileMissing: true }
    } catch {}
    return unavailable
  }
}

export function readEngineTracks(root: string, playlistId: number, includeRuntime = true) {
  if (!path.isAbsolute(root)) throw new Error('Engine DJ 设备路径无效')
  if (!Number.isSafeInteger(playlistId) || playlistId === 0)
    throw new Error('Engine DJ 歌单 ID 无效')
  const canonicalRoot = realpathSync(root)
  const historyId = playlistId > 0 ? getPioneerHistoryId(playlistId) : null
  const isFolder = playlistId < 0
  const folderRowId = isFolder ? -playlistId : 0
  const database = historyId === null ? 'm.db' : 'hm.db'
  return readLibrary(
    canonicalRoot,
    (db) => {
      const uuid = db.prepare('SELECT uuid FROM Information LIMIT 1').get()?.uuid
      const all = playlistId === ALL_TRACKS
      const playlistName = all
        ? 'All Tracks'
        : historyId !== null
          ? db
              .prepare('SELECT title FROM Historylist WHERE id=? AND coalesce(isDeleted,0)=0')
              .get(historyId)?.title
          : db
              .prepare('SELECT title FROM Playlist WHERE id = ?')
              .get(isFolder ? folderRowId : playlistId)?.title
      if (typeof playlistName !== 'string') throw new Error('未找到 Engine DJ 歌单')
      const hasTrackRating = (
        db.prepare('PRAGMA table_info(Track)').all() as Array<{ name?: unknown }>
      ).some((col) => String(col.name || '') === 'rating')
      const columnsWithRating = hasTrackRating
        ? `${TRACK_COLUMNS}, t.rating AS rating`
        : `${TRACK_COLUMNS}, 0 AS rating`
      let rows: Array<Record<string, unknown>>
      if (isFolder) {
        const treeRows = db
          .prepare('SELECT id, parentListId AS parent, nextListId AS next FROM Playlist')
          .all() as Array<LinkedRow & { parent: number }>
        const siblings = new Map<number, Array<LinkedRow & { parent: number }>>()
        for (const row of treeRows) {
          const group = siblings.get(row.parent)
          if (group) group.push(row)
          else siblings.set(row.parent, [row])
        }
        const targetListIds: number[] = [folderRowId]
        const visited = new Set<number>([folderRowId])
        const collect = (parent: number) => {
          const children = siblings.get(parent) || []
          let sorted: Array<LinkedRow & { parent: number }>
          try {
            sorted = ordered(children)
          } catch {
            sorted = children
          }
          for (const child of sorted) {
            if (visited.has(child.id)) continue
            visited.add(child.id)
            targetListIds.push(child.id)
            if (siblings.has(child.id)) collect(child.id)
          }
        }
        collect(folderRowId)
        const rawFolderRows = db
          .prepare(
            'SELECT e.id, e.listId, e.nextEntityId AS next, ' +
              columnsWithRating +
              ` FROM PlaylistEntity e LEFT JOIN Track t ON t.id = CASE
        WHEN e.databaseUuid = (SELECT uuid FROM Information LIMIT 1) THEN e.trackId
        ELSE (SELECT id FROM Track WHERE originDatabaseUuid = e.databaseUuid AND originTrackId = e.trackId)
        END WHERE e.listId IN (${targetListIds.map(() => '?').join(', ')})`
          )
          .all(...targetListIds) as Array<Record<string, unknown> & LinkedRow & { listId: number }>
        const byList = new Map<number, typeof rawFolderRows>()
        for (const row of rawFolderRows) {
          const list = byList.get(row.listId)
          if (list) list.push(row)
          else byList.set(row.listId, [row])
        }
        const seenTrackIds = new Set<number>()
        rows = []
        for (const listId of targetListIds) {
          const listRows = byList.get(listId)
          if (!listRows?.length) continue
          let orderedListRows: typeof listRows
          try {
            orderedListRows = ordered(listRows)
          } catch {
            orderedListRows = listRows
          }
          for (const row of orderedListRows) {
            const trackId = Number(row.trackId) || 0
            if (!trackId || seenTrackIds.has(trackId)) continue
            seenTrackIds.add(trackId)
            rows.push(row)
          }
        }
      } else {
        const raw = all
          ? db
              .prepare('SELECT t.id AS id, ' + columnsWithRating + ' FROM Track t ORDER BY t.id')
              .all()
          : historyId !== null
            ? db
                .prepare(
                  'SELECT e.id, ' +
                    columnsWithRating +
                    ' FROM HistorylistEntity e LEFT JOIN Track t ON t.id=e.trackId WHERE e.listId=? ORDER BY e.startTime,e.id'
                )
                .all(historyId)
            : db
                .prepare(
                  'SELECT e.id, e.nextEntityId AS next, ' +
                    columnsWithRating +
                    ` FROM PlaylistEntity e LEFT JOIN Track t ON t.id = CASE
        WHEN e.databaseUuid = (SELECT uuid FROM Information LIMIT 1) THEN e.trackId
        ELSE (SELECT id FROM Track WHERE originDatabaseUuid = e.databaseUuid AND originTrackId = e.trackId)
        END WHERE e.listId = ?`
                )
                .all(playlistId)
        rows =
          all || historyId !== null ? raw : ordered(raw as ((typeof raw)[number] & LinkedRow)[])
      }
      const hasArtwork = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='AlbumArt'")
        .get()
      const artwork = hasArtwork
        ? db.prepare(
            'SELECT a.hash,t.dateAdded FROM Track t LEFT JOIN AlbumArt a ON a.id=t.albumArtId WHERE t.id=?'
          )
        : null
      const performance = performanceTable(db)
      const tracks: IPioneerPlaylistTrack[] = rows.map((row, index) => {
        const storedPath = String(row.path || '')
        const audio = resolveAudio(canonicalRoot, storedPath)
        const fileName = String(row.filename || path.posix.basename(storedPath))
        const fileFormat = path.extname(fileName).slice(1).toUpperCase()
        const durationSec = Math.max(0, Math.floor(Number(row.length) || 0))
        const extra = artwork?.get(Number(row.trackId))
        const digest = extra?.hash
        const cover =
          digest instanceof Uint8Array && digest.length === 20
            ? resolveAudio(
                canonicalRoot,
                'Artwork/' + Buffer.from(digest).toString('base64url') + '.jpg'
              )
            : undefined
        return {
          ...(cover && !cover.fileMissing ? { coverPath: cover.filePath } : {}),
          ...(Number(extra?.dateAdded) > 0 && Number(extra?.dateAdded) < 1e11
            ? { dateAdded: new Date(Number(extra?.dateAdded) * 1000).toISOString() }
            : {}),
          rowKey: `engine:${uuid}:${playlistId}:${row.id}`,
          trackId: Number(row.trackId),
          playlistId,
          playlistName,
          entryIndex: index + 1,
          ...audio,
          ...(performance && row.trackId
            ? {
                analyzePath: `engine-dj/${database}/${uuid}/${row.trackId}`,
                ...(includeRuntime ? readPerformance(db, performance, Number(row.trackId)) : {})
              }
            : {}),
          fileName,
          fileFormat,
          container: fileFormat,
          title: String(row.title || fileName),
          artist: String(row.artist || ''),
          album: String(row.album || ''),
          label: String(row.label || ''),
          genre: String(row.genre || ''),
          comment: String(row.comment || ''),
          rating: toOptionalTrackRating(mapEngineDjRatingToTrackRating(row.rating)),
          bpm: Number(row.bpmAnalyzed) || Number(row.bpm) || undefined,
          bitrate: Number(row.bitrate) || undefined,
          key: typeof row.key === 'number' ? ENGINE_KEYS[row.key] : undefined,
          year: Number(row.year) || undefined,
          durationSec,
          duration: [Math.floor(durationSec / 60), durationSec % 60]
            .map((v) => String(v).padStart(2, '0'))
            .join(':')
        }
      })
      return {
        drivePath: root,
        databasePath: engineDatabasePath(root, database),
        libraryType: 'engineLibrary',
        playlistName,
        playlistId,
        trackTotal: tracks.length,
        tracks
      }
    },
    database
  )
}
