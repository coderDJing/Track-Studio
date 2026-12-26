import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { getCoreFsDirName } from '../../coreLibraries'
import { mainFilePathKey } from '../../filePathComparison'
import { getLibraryDb, isCurrentLibraryDb, type SqliteDatabase } from '../../libraryDb'
import { NODE_UUID_MARKER_FILE, readUuidMarker, toNodeRow } from '../../libraryTreeDbHelpers'
import { createLibraryDirectoryCheck } from '../../services/managedAudioReferences'
import store from '../../store'

// 只按当前数据库的 UUID 链解析，不能拿用户上次保存的路径当作写入目标。
function resolvePlaylist(db: SqliteDatabase, databaseDir: string, playlistId: string) {
  const row = db.prepare(
    'SELECT uuid, parent_uuid, node_type, dir_name, sort_order FROM library_nodes WHERE uuid = ?'
  )
  const playlist = toNodeRow(row.get(playlistId))
  if (playlist?.nodeType !== 'songList') return null
  const parts: string[] = []
  const seen = new Set<string>()
  let node = playlist
  while (node.nodeType !== 'library') {
    const { dirName, parentUuid, uuid } = node
    if (
      seen.has(uuid) ||
      !parentUuid ||
      !dirName ||
      dirName === '.' ||
      dirName === '..' ||
      /[\\/\0]/.test(dirName) ||
      (process.platform === 'win32' && /:|[. ]$/.test(dirName))
    )
      return null
    parts.push(dirName)
    seen.add(uuid)
    const parent = toNodeRow(row.get(parentUuid))
    if (!parent || (parent.nodeType !== 'dir' && parent.nodeType !== 'library')) return null
    node = parent
  }
  if (node.dirName !== getCoreFsDirName('FilterLibrary') || !node.parentUuid) return null
  const root = toNodeRow(row.get(node.parentUuid))
  if (root?.nodeType !== 'root' || root.parentUuid !== null || root.dirName !== 'library')
    return null
  parts.reverse()
  return {
    absPath: path.join(databaseDir, root.dirName, node.dirName, ...parts),
    name: parts.join(' / ')
  }
}

export async function openAutoImportTarget(playlistId: string) {
  const databaseDir = store.databaseDir
  if (!databaseDir || !playlistId || !path.isAbsolute(databaseDir)) return null
  const db = getLibraryDb()
  if (!db) return null
  const target = resolvePlaylist(db, databaseDir, playlistId)
  if (!target) return null
  const { absPath } = target
  const physical = await createLibraryDirectoryCheck(databaseDir).catch(() => null)
  if (!physical || !(await physical(absPath))) return null
  const original = await lstat(absPath, { bigint: true }).catch(() => null)
  if (!original?.isDirectory()) return null
  const currentLibrary = () =>
    isCurrentLibraryDb(db) && mainFilePathKey(store.databaseDir) === mainFilePathKey(databaseDir)
  const verify = async () => {
    if (!currentLibrary() || !(await physical(absPath))) return false
    const marker = await lstat(path.join(absPath, NODE_UUID_MARKER_FILE)).catch(() => null)
    if (!marker?.isFile() || (await readUuidMarker(absPath)) !== playlistId) return false
    const current = await lstat(absPath, { bigint: true }).catch(() => null)
    return (
      !!current?.isDirectory() &&
      original.dev === current.dev &&
      original.ino === current.ino &&
      currentLibrary() &&
      mainFilePathKey(resolvePlaylist(db, databaseDir, playlistId)?.absPath) ===
        mainFilePathKey(absPath)
    )
  }
  return (await verify()) ? { ...target, databaseDir, verify, currentLibrary } : null
}

export async function resolveAutoImportPlaylist(playlistId: string) {
  const target = await openAutoImportTarget(playlistId)
  return target ? { absPath: target.absPath, name: target.name } : null
}
