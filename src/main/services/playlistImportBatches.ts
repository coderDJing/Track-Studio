import path from 'node:path'
import { getCoreFsDirName } from '../coreLibraries'
import { getLibraryDb, type SqliteDatabase } from '../libraryDb'
import { findLibraryNodeByPath } from '../libraryTreeDb'
import { mainFilePathKey } from '../filePathComparison'
import store from '../store'
import { insertImportBatch, moveImportMember, readImportBatches } from './playlistImportBatchStore'

function filterLibraryRelative(directory: string) {
  if (!store.databaseDir || !directory) return null
  const root = path.join(store.databaseDir, 'library', getCoreFsDirName('FilterLibrary'))
  const relative = path.relative(root, directory)
  return relative &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
    ? path.relative(store.databaseDir, directory)
    : null
}
const playlistAt = (directory: string) => {
  const relative = filterLibraryRelative(directory)
  if (!relative) return null
  const node = findLibraryNodeByPath(relative)
  return node?.nodeType === 'songList' ? node.uuid : null
}
export function recordPlaylistImport(root: string, files: string[], startedAt: number) {
  const playlist = playlistAt(root)
  if (!playlist) return
  const db = getLibraryDb()
  if (!db) throw new Error('library-database-unavailable')
  const names = new Map<string, string>()
  for (const file of files) {
    const relative = path.relative(root, file)
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith('..' + path.sep) ||
      path.isAbsolute(relative)
    )
      continue
    names.set(mainFilePathKey(relative), relative.split(path.sep).join('/'))
  }
  insertImportBatch(db, playlist, [...names.values()], startedAt)
}
export function listPlaylistImports(root: string, playlist: string) {
  if (!playlist || playlistAt(root) !== playlist)
    throw new Error('playlist-import-source-unavailable')
  const db = getLibraryDb()
  if (!db) throw new Error('library-database-unavailable')
  return readImportBatches(db, playlist, root)
}

export function remapImportedFile(
  db: SqliteDatabase,
  from: string,
  to: string,
  replaceDestination = false
) {
  if (replaceDestination && to && mainFilePathKey(from) !== mainFilePathKey(to)) {
    // A restored or replaced file may take the name of a different batch member.
    remapImportedFile(db, to, '')
  }
  let dir = path.dirname(from)
  while (filterLibraryRelative(dir)) {
    const playlist = playlistAt(dir)
    if (playlist) {
      const next = to ? path.relative(dir, to) : ''
      const stays =
        next && next !== '..' && !next.startsWith('..' + path.sep) && !path.isAbsolute(next)
      moveImportMember(
        db,
        playlist,
        path.relative(dir, from).split(path.sep).join('/'),
        stays ? next.split(path.sep).join('/') : undefined
      )
      break
    }
    dir = path.dirname(dir)
  }
}
