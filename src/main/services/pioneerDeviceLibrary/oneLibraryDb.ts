import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  PioneerHistorySession,
  PioneerPlaylistNodeRecord,
  PioneerPlaylistTrackLoadResult,
  PioneerPlaylistTrackRecordRaw,
  PioneerPlaylistTreeLoadResult
} from './types'

type SqliteDatabase = {
  pragma: (source: string, options?: { simple?: boolean }) => unknown
  prepare: (sql: string) => {
    all: (...params: unknown[]) => Record<string, unknown>[]
    get: (...params: unknown[]) => Record<string, unknown> | undefined
  }
  close: () => void
}

type SqliteDatabaseCtor = new (
  path: string,
  options?: { readonly?: boolean; fileMustExist?: boolean; timeout?: number }
) => SqliteDatabase

export type OneLibraryPlaylistRow = {
  id?: number
  parentId?: number
  name?: string
  attribute?: number
  order?: number
}

export class OneLibraryPlaylistNotFoundError extends Error {
  constructor(playlistId: number) {
    super(`未找到 OneLibrary 歌单: ${playlistId}`)
    this.name = 'OneLibraryPlaylistNotFoundError'
  }
}

type PlaylistTrackRow = {
  playlistId?: number
  trackId?: number
  entryIndex?: number
  title?: string
  artist?: string
  album?: string
  label?: string
  genre?: string
  filePath?: string
  fileName?: string
  keyText?: string
  bpmx100?: number
  durationSec?: number
  bitrate?: number
  sampleRate?: number
  sampleDepth?: number
  trackNumber?: number
  discNumber?: number
  year?: number
  analyzePath?: string
  comment?: string
  rating?: number
  colorId?: number
  colorName?: string
  dateAdded?: string
  artworkId?: number
  artworkPath?: string
}

// rekordbox OneLibrary 的公开互操作密钥，不是 FRKB 自有 secret。
const ONE_LIBRARY_SQLITE_KEY = 'r8gddnr4k847830ar6cqzbkk0el6qytmb3trbbx805jm74vez64i5o8fnrqryqls'

const escapePragmaString = (value: string) => String(value || '').replace(/'/g, "''")

const getSqliteDatabaseCtor = (): SqliteDatabaseCtor => {
  try {
    return require('better-sqlite3-multiple-ciphers') as SqliteDatabaseCtor
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error || 'unknown error')
    throw new Error(`better-sqlite3-multiple-ciphers 不可用: ${detail}`, { cause: error })
  }
}

const verifyOneLibraryConnection = (db: SqliteDatabase) => {
  db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'playlist' LIMIT 1"
  ).get()
}

const openOneLibraryDatabase = (databasePath: string): SqliteDatabase => {
  const Database = getSqliteDatabaseCtor()
  const attempts = [{ legacy: null }, { legacy: 4 }]
  let lastError: Error | null = null

  for (const attempt of attempts) {
    const db = new Database(databasePath, {
      readonly: true,
      fileMustExist: true,
      timeout: 5000
    })

    try {
      db.pragma("cipher = 'sqlcipher'")
      if (attempt.legacy !== null) {
        db.pragma(`legacy = ${attempt.legacy}`)
      }
      db.pragma(`key = '${escapePragmaString(ONE_LIBRARY_SQLITE_KEY)}'`)
      db.pragma('foreign_keys = ON')
      db.pragma('busy_timeout = 5000')
      verifyOneLibraryConnection(db)
      return db
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error || 'unknown error'))
      try {
        db.close()
      } catch {}
    }
  }

  throw new Error(lastError?.message || '无法打开 OneLibrary 数据库')
}

// SQLite can create -shm and an empty -wal on the source volume even when
// opened read-only. Only the private copy may acquire those files.
async function readRevision(file: string, optional = false) {
  try {
    const stat = await fs.lstat(file, { bigint: true })
    if (!stat.isFile()) throw new Error('OneLibrary 只支持常规数据库文件')
    const { dev, ino, size, mtimeNs, ctimeNs } = stat
    return { size, identity: [dev, ino, size, mtimeNs, ctimeNs].join(':') }
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function readOneLibraryCopy<T>(file: string, read: (db: SqliteDatabase) => T): Promise<T> {
  const revision = () =>
    Promise.all([
      readRevision(file),
      readRevision(file + '-wal', true),
      readRevision(file + '-journal', true)
    ])
  const before = await revision()
  if (before[2]?.size)
    throw new Error('OneLibrary 有未完成的事务，请在 rekordbox 中正常弹出设备后重试')
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-one-read-'))
  const copy = path.join(dir, 'exportLibrary.db')
  try {
    await fs.copyFile(file, copy, fs.constants.COPYFILE_EXCL)
    // A nonempty WAL can contain committed changes. SQLite rebuilds the
    // shared memory index locally, so never bring across the source's SHM.
    if (before[1]?.size) await fs.copyFile(file + '-wal', copy + '-wal', fs.constants.COPYFILE_EXCL)
    const after = await revision()
    if (before.some((item, i) => item?.identity !== after[i]?.identity)) {
      throw new Error('读取期间 U 盘已更新，请重试')
    }
    const db = openOneLibraryDatabase(copy)
    try {
      return read(db)
    } finally {
      db.close()
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

const toSafeNumber = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const toOptionalNumber = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

const toSafeText = (value: unknown) => String(value || '').trim()

export const normalizeOneLibraryPlaylistTreeRows = (
  rows: OneLibraryPlaylistRow[]
): PioneerPlaylistNodeRecord[] =>
  rows.map((row, index) => {
    const attribute = toSafeNumber(row?.attribute)
    const rawOrder = Number(row?.order)
    const order = Number.isFinite(rawOrder) && rawOrder >= 0 ? Math.round(rawOrder) : index
    return {
      id: toSafeNumber(row?.id),
      parentId: toSafeNumber(row?.parentId),
      name: toSafeText(row?.name),
      isFolder: attribute === 1,
      order,
      sortOrder: order
    }
  })

export function readOneLibraryPlaylistTree(
  databasePath: string
): Promise<PioneerPlaylistTreeLoadResult> {
  return readOneLibraryCopy(databasePath, (db) => {
    const rows = db
      .prepare(
        `
          SELECT
            p."playlist_id" AS id,
            p."playlist_id_parent" AS parentId,
            p."name" AS name,
            p."attribute" AS attribute,
            p."sequenceNo" AS "order"
          FROM "playlist" p
          ORDER BY p."sequenceNo", p."playlist_id"
        `
      )
      .all() as OneLibraryPlaylistRow[]

    const nodes = normalizeOneLibraryPlaylistTreeRows(rows)

    return {
      databasePath,
      nodeTotal: nodes.length,
      folderTotal: nodes.filter((node) => node.isFolder).length,
      playlistTotal: nodes.filter((node) => !node.isFolder).length,
      nodes
    }
  })
}

export function readOneLibraryPlaylistTracks(
  databasePath: string,
  playlistId: number,
  isHistory = false,
  options?: { includeMissingEntries?: boolean }
): Promise<PioneerPlaylistTrackLoadResult> {
  return readOneLibraryCopy(databasePath, (db) => {
    const parentTable = isHistory ? 'history' : 'playlist'
    const entriesTable = isHistory ? 'history_content' : 'playlist_content'
    const parentKey = isHistory ? 'history_id' : 'playlist_id'
    const contentJoin = isHistory || options?.includeMissingEntries ? 'LEFT JOIN' : 'INNER JOIN'
    const playlistRow = db
      .prepare(
        `
          SELECT
            p."${parentKey}" AS id,
            p."name" AS name${isHistory ? '' : ',\n            p."attribute" AS attribute'}
          FROM "${parentTable}" p
          WHERE p."${parentKey}" = ?
          LIMIT 1
        `
      )
      .get(playlistId) as { id?: number; name?: string; attribute?: number } | undefined

    if (!playlistRow?.id) {
      throw new OneLibraryPlaylistNotFoundError(playlistId)
    }

    const isFolder = !isHistory && toSafeNumber(playlistRow.attribute) === 1
    let descendantPlaylistIds: number[] = []
    if (isFolder) {
      const treeRows = db
        .prepare(
          `
            SELECT
              p."playlist_id" AS id,
              p."playlist_id_parent" AS parentId,
              p."attribute" AS attribute,
              p."sequenceNo" AS "order"
            FROM "playlist" p
            ORDER BY p."sequenceNo", p."playlist_id"
          `
        )
        .all() as Array<{ id?: number; parentId?: number; attribute?: number; order?: number }>
      const childrenByParent = new Map<number, Array<{ id: number; isFolder: boolean }>>()
      for (const row of treeRows) {
        const id = toSafeNumber(row?.id)
        const parentId = toSafeNumber(row?.parentId)
        if (!id) continue
        const list = childrenByParent.get(parentId) || []
        list.push({ id, isFolder: toSafeNumber(row?.attribute) === 1 })
        childrenByParent.set(parentId, list)
      }
      const visited = new Set<number>([playlistId])
      const collect = (folderId: number) => {
        for (const child of childrenByParent.get(folderId) || []) {
          if (visited.has(child.id)) continue
          visited.add(child.id)
          if (child.isFolder) collect(child.id)
          else descendantPlaylistIds.push(child.id)
        }
      }
      collect(playlistId)
    }

    const contentColumns = new Set(
      (db.prepare('PRAGMA table_info("content")').all() as Array<{ name?: string }>)
        .map((col) => String(col?.name || ''))
        .filter(Boolean)
    )
    const hasRatingColumn = contentColumns.has('rating')
    const hasColorIdColumn = contentColumns.has('color_id')
    const hasColorTable = Boolean(
      db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'color' LIMIT 1")
        .get()
    )

    const colorNames: Record<number, string> = {}
    if (hasColorTable) {
      const colorRows = db
        .prepare(
          'SELECT "color_id" AS id, "name" AS name FROM "color" WHERE "color_id" BETWEEN 1 AND 8 ORDER BY "color_id"'
        )
        .all() as Array<{ id?: number; name?: string }>
      for (const item of colorRows) {
        const id = toSafeNumber(item?.id)
        const name = toSafeText(item?.name)
        if (id >= 1 && id <= 8 && name) {
          colorNames[id] = name
        }
      }
    }

    if (isFolder && !descendantPlaylistIds.length) {
      return {
        databasePath,
        playlistId,
        playlistName: toSafeText(playlistRow?.name),
        trackTotal: 0,
        tracks: [],
        colorNames
      }
    }

    const whereClause = isFolder
      ? `pc."playlist_id" IN (${descendantPlaylistIds.map(() => '?').join(', ')})`
      : `pc."${parentKey}" = ?`
    const queryParams = isFolder ? descendantPlaylistIds : [playlistId]

    const rawRows = db
      .prepare(
        `
          SELECT
            pc."${parentKey}" AS playlistId,
            pc."content_id" AS trackId,
            pc."sequenceNo" AS entryIndex,
            c."title" AS title,
            a."name" AS artist,
            al."name" AS album,
            lb."name" AS label,
            g."name" AS genre,
            c."path" AS filePath,
            c."fileName" AS fileName,
            k."name" AS keyText,
            c."bpmx100" AS bpmx100,
            c."length" AS durationSec,
            c."bitrate" AS bitrate,
            c."samplingRate" AS sampleRate,
            c."bitDepth" AS sampleDepth,
            c."trackNo" AS trackNumber,
            c."discNo" AS discNumber,
            c."releaseYear" AS year,
            c."analysisDataFilePath" AS analyzePath,
            c."djComment" AS comment,
            ${hasRatingColumn ? 'COALESCE(c."rating", 0)' : '0'} AS rating,
            ${hasColorIdColumn ? 'COALESCE(c."color_id", 0)' : '0'} AS colorId,
            c."dateAdded" AS dateAdded,
            c."image_id" AS artworkId,
            i."path" AS artworkPath
          FROM "${entriesTable}" pc
          ${contentJoin} "content" c ON c."content_id" = pc."content_id"
          LEFT JOIN "artist" a ON a."artist_id" = c."artist_id_artist"
          LEFT JOIN "album" al ON al."album_id" = c."album_id"
          LEFT JOIN "label" lb ON lb."label_id" = c."label_id"
          LEFT JOIN "genre" g ON g."genre_id" = c."genre_id"
          LEFT JOIN "key" k ON k."key_id" = c."key_id"
          LEFT JOIN "image" i ON i."image_id" = c."image_id"
          WHERE ${whereClause}
          ORDER BY pc."sequenceNo", pc."content_id"
        `
      )
      .all(...queryParams) as PlaylistTrackRow[]

    let rows = rawRows
    if (isFolder) {
      const playlistOrder = new Map(descendantPlaylistIds.map((id, index) => [id, index]))
      rows = rawRows.slice().sort((left, right) => {
        const orderDiff =
          (playlistOrder.get(toSafeNumber(left?.playlistId)) ?? Number.MAX_SAFE_INTEGER) -
          (playlistOrder.get(toSafeNumber(right?.playlistId)) ?? Number.MAX_SAFE_INTEGER)
        if (orderDiff !== 0) return orderDiff
        return toSafeNumber(left?.entryIndex) - toSafeNumber(right?.entryIndex)
      })
      const seenTrackIds = new Set<number>()
      const deduped: PlaylistTrackRow[] = []
      for (const row of rows) {
        const trackId = toSafeNumber(row?.trackId)
        if (!trackId || seenTrackIds.has(trackId)) continue
        seenTrackIds.add(trackId)
        deduped.push({
          ...row,
          playlistId,
          entryIndex: deduped.length + 1
        })
      }
      rows = deduped
    }

    const tracks: PioneerPlaylistTrackRecordRaw[] = rows.map((row) => {
      const colorId = toSafeNumber(row?.colorId)
      return {
        playlistId: toSafeNumber(row?.playlistId) || playlistId,
        trackId: toSafeNumber(row?.trackId),
        entryIndex: toSafeNumber(row?.entryIndex),
        title: toSafeText(row?.title),
        artist: toSafeText(row?.artist),
        album: toSafeText(row?.album),
        label: toSafeText(row?.label),
        genre: toSafeText(row?.genre),
        filePath: toSafeText(row?.filePath),
        fileName: toSafeText(row?.fileName),
        keyText: toSafeText(row?.keyText),
        bpm:
          typeof row?.bpmx100 === 'number' && Number.isFinite(row.bpmx100)
            ? row.bpmx100 / 100
            : undefined,
        durationSec: toSafeNumber(row?.durationSec),
        bitrate: toOptionalNumber(row?.bitrate),
        sampleRate: toOptionalNumber(row?.sampleRate),
        sampleDepth: toOptionalNumber(row?.sampleDepth),
        trackNumber: toOptionalNumber(row?.trackNumber),
        discNumber: toOptionalNumber(row?.discNumber),
        year: toOptionalNumber(row?.year),
        analyzePath: toSafeText(row?.analyzePath),
        comment: toSafeText(row?.comment),
        rating: toSafeNumber(row?.rating),
        colorId,
        colorName: colorId >= 1 && colorId <= 8 ? colorNames[colorId] : undefined,
        dateAdded: toSafeText(row?.dateAdded),
        artworkId: toOptionalNumber(row?.artworkId),
        artworkPath: toSafeText(row?.artworkPath)
      }
    })

    return {
      databasePath,
      playlistId,
      playlistName: toSafeText(playlistRow?.name),
      trackTotal: tracks.length,
      tracks,
      colorNames
    }
  })
}

export function readOneLibraryHistory(databasePath: string): Promise<PioneerHistorySession[]> {
  return readOneLibraryCopy(databasePath, (db) => {
    const tableCount = db
      .prepare(
        "SELECT count(*) AS count FROM sqlite_master WHERE name IN ('history', 'history_content') AND type = 'table'"
      )
      .get()?.count
    if (tableCount !== 2) return []
    return db
      .prepare(
        `
        SELECT h.history_id AS id, h.name
        FROM history h
        WHERE EXISTS (SELECT 1 FROM history_content hc WHERE hc.history_id = h.history_id)
        ORDER BY h.sequenceNo DESC, h.history_id DESC
      `
      )
      .all()
      .map((row) => ({ id: toSafeNumber(row.id), name: toSafeText(row.name) }))
  })
}
