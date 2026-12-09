import { remapAnalysisLock } from './analysisLocks'
import { remapImportedFile } from './playlistImportBatches'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { getCoreFsDirName } from '../coreLibraries'
import { absToLibraryRelative, libraryRelativeToAbs } from '../curatedLibrarySync/paths'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb, type SqliteDatabase } from '../libraryDb'
import { findLibraryNodeByPath, findSongListRootByPath } from '../libraryTreeDb'
import { log } from '../log'
import store from '../store'
import type { RelatedTrackVersion, TrackVersionKind } from '../../shared/trackVersions'

type VersionFile = { id: string; relative_path: string }
type RelatedVersionFile = VersionFile & { is_source: number; kind: TrackVersionKind | null }

const findVersionFile = (db: SqliteDatabase, relativePath: string) =>
  db
    .prepare(
      'SELECT id, relative_path FROM track_version_files WHERE frkb_file_path_key(relative_path) = ?'
    )
    .get(mainFilePathKey(relativePath)) as VersionFile | undefined

export function recordTrackVersion(
  sourceFilePath: string,
  versionFilePath: string,
  kind: TrackVersionKind = 'edit'
): void {
  const sourcePath = absToLibraryRelative(sourceFilePath)
  const versionPath = absToLibraryRelative(versionFilePath)
  const db = getLibraryDb()
  if (
    !db ||
    !sourcePath ||
    !versionPath ||
    mainFilePathKey(sourcePath) === mainFilePathKey(versionPath)
  ) {
    throw new Error('无法保存曲目版本关系')
  }
  db.transaction(() => {
    const insertFile = db.prepare(
      'INSERT INTO track_version_files (id, relative_path) VALUES (?, ?)'
    )
    const source = findVersionFile(db, sourcePath)
    const sourceId = source?.id ?? randomUUID()
    if (!source) insertFile.run(sourceId, sourcePath)
    // The operation just created this file. A leftover entry for the same path
    // belongs to an older file that was removed outside FRKB.
    const previous = findVersionFile(db, versionPath)
    if (previous) {
      db.prepare('UPDATE track_version_files SET relative_path = NULL WHERE id = ?').run(
        previous.id
      )
    }
    const versionId = randomUUID()
    insertFile.run(versionId, versionPath)
    db.prepare('INSERT INTO track_versions (source_id, version_id, kind) VALUES (?, ?, ?)').run(
      sourceId,
      versionId,
      kind
    )
  })()
}

export function remapTrackVersionFileInTransaction(
  db: SqliteDatabase,
  fromFilePath: string,
  toFilePath: string,
  replaceDestination = false
): void {
  const from = absToLibraryRelative(fromFilePath)
  if (!from) return
  const to = absToLibraryRelative(toFilePath)
  remapImportedFile(db, fromFilePath, toFilePath, replaceDestination)
  const source = findVersionFile(db, from)
  if (!source && !replaceDestination) return
  const destination = to ? findVersionFile(db, to) : undefined
  const update = db.prepare('UPDATE track_version_files SET relative_path = ? WHERE id = ?')
  if (destination && destination.id !== source?.id) update.run(null, destination.id)
  if (source) update.run(to, source.id)
}

export function remapTrackVersionFile(
  fromFilePath: string,
  toFilePath: string,
  options?: { replaceDestination: boolean }
): void {
  try {
    remapAnalysisLock(fromFilePath, toFilePath)
    if (!absToLibraryRelative(fromFilePath)) return
    const db = getLibraryDb()
    if (!db) return
    db.transaction(() => {
      remapTrackVersionFileInTransaction(db, fromFilePath, toFilePath, options?.replaceDestination)
    })()
  } catch (error) {
    log.error('[track-versions] move file reference failed', { fromFilePath, toFilePath, error })
  }
}

const getVersionLibraryName = (relativePath: string) => {
  const rootDir = relativePath.split('/')[0]
  return (['FilterLibrary', 'CuratedLibrary'] as const).find(
    (name) => mainFilePathKey(getCoreFsDirName(name)) === mainFilePathKey(rootDir)
  )
}

export const isTrackVersionLibraryPath = (filePath: string): boolean => {
  const relativePath = absToLibraryRelative(filePath)
  return Boolean(relativePath && getVersionLibraryName(relativePath))
}

async function findVersionPlaylist(filePath: string, databaseRoot: string) {
  const playlistRoot = await findSongListRootByPath(path.dirname(filePath), databaseRoot)
  if (!playlistRoot) return null
  const playlist = findLibraryNodeByPath(path.relative(databaseRoot, playlistRoot), databaseRoot)
  return playlist?.nodeType === 'songList' ? playlist : null
}

export async function recordGeneratedTrackVersions(
  sourceFilePath: string,
  versions: ReadonlyArray<{ filePath: string; kind: TrackVersionKind }>
): Promise<void> {
  const databaseRoot = store.databaseDir
  if (!databaseRoot || !isTrackVersionLibraryPath(sourceFilePath)) return
  const eligible = versions.filter(({ filePath }) => isTrackVersionLibraryPath(filePath))
  if (!eligible.length || !(await findVersionPlaylist(sourceFilePath, databaseRoot))) return

  const playlistByDirectory = new Map<string, ReturnType<typeof findVersionPlaylist>>()
  const resolved = await Promise.all(
    eligible.map(async (version) => {
      const directory = path.dirname(version.filePath)
      let playlist = playlistByDirectory.get(directory)
      if (!playlist) {
        playlist = findVersionPlaylist(version.filePath, databaseRoot)
        playlistByDirectory.set(directory, playlist)
      }
      return (await playlist) ? version : null
    })
  )
  if (!resolved.some(Boolean) || databaseRoot !== store.databaseDir) return
  const db = getLibraryDb()
  if (!db) throw new Error('无法保存曲目版本关系')
  db.transaction(() => {
    for (const version of resolved) {
      if (version) recordTrackVersion(sourceFilePath, version.filePath, version.kind)
    }
  })()
}

export const recordConvertedTrackVersion = (sourceFilePath: string, versionFilePath: string) =>
  recordGeneratedTrackVersions(sourceFilePath, [{ filePath: versionFilePath, kind: 'conversion' }])

async function resolveVersion(
  row: RelatedVersionFile,
  databaseRoot: string
): Promise<RelatedTrackVersion | null> {
  const filePath = libraryRelativeToAbs(row.relative_path)
  const libraryName = getVersionLibraryName(row.relative_path)
  if (!filePath || !libraryName) return null
  const fileStat = await stat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  })
  if (!fileStat?.isFile() || databaseRoot !== store.databaseDir) return null
  const playlist = await findVersionPlaylist(filePath, databaseRoot)
  if (!playlist) return null
  return {
    id: row.id,
    fileName: path.basename(filePath),
    filePath,
    songListUuid: playlist.uuid,
    playlistName: playlist.dirName,
    libraryName,
    isSource: row.is_source === 1,
    kind: row.kind
  }
}

export async function listTrackVersions(filePath: string): Promise<RelatedTrackVersion[]> {
  const relativePath = absToLibraryRelative(filePath)
  const databaseRoot = store.databaseDir
  if (!relativePath || !databaseRoot) return []
  const db = getLibraryDb()
  const file = db && findVersionFile(db, relativePath)
  if (!db || !file) return []
  const rows = db
    .prepare(
      `
    WITH RECURSIVE family(id) AS (
      SELECT ?
      UNION
      SELECT source_id FROM track_versions JOIN family ON version_id = family.id
      UNION
      SELECT version_id FROM track_versions JOIN family ON source_id = family.id
    )
    SELECT f.id, f.relative_path, current.source_id IS NOT NULL AS is_source,
           COALESCE(current.kind, related.kind) AS kind
    FROM family JOIN track_version_files f ON f.id = family.id
    LEFT JOIN track_versions current ON current.version_id = ? AND current.source_id = f.id
    LEFT JOIN track_versions related ON related.version_id = f.id
    WHERE f.id <> ? AND f.relative_path IS NOT NULL
    ORDER BY is_source DESC, f.relative_path
  `
    )
    .all(file.id, file.id, file.id) as RelatedVersionFile[]
  const versions = await Promise.all(rows.map((row) => resolveVersion(row, databaseRoot)))
  if (databaseRoot !== store.databaseDir) return []
  return versions.filter((item): item is RelatedTrackVersion => item !== null)
}
