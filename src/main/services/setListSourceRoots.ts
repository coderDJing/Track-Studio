import path = require('path')
import type { ISongInfo } from '../../types/globals'
import { loadWaveformSurfaceAvailabilityByMeta } from '../libraryCacheDb'
import { loadLibraryNodes, type LibraryNodeRow } from '../libraryTreeDb'
import store from '../store'

function buildLibraryNodePathMap(rows: readonly LibraryNodeRow[]): Map<string, string> {
  const childrenByParent = new Map<string, LibraryNodeRow[]>()
  for (const row of rows) {
    if (!row.parentUuid) continue
    const list = childrenByParent.get(row.parentUuid)
    if (list) {
      list.push(row)
    } else {
      childrenByParent.set(row.parentUuid, [row])
    }
  }
  const root = rows.find((row) => row.parentUuid === null && row.nodeType === 'root')
  if (!root) return new Map()

  const pathByUuid = new Map<string, string>()
  pathByUuid.set(root.uuid, root.dirName)
  const queue: LibraryNodeRow[] = [root]
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i]
    const parentPath = pathByUuid.get(current.uuid)
    if (!parentPath) continue
    const children = childrenByParent.get(current.uuid) || []
    for (const child of children) {
      const childPath = path.join(parentPath, child.dirName)
      pathByUuid.set(child.uuid, childPath)
      queue.push(child)
    }
  }
  return pathByUuid
}

export function buildPlaylistRootByUuidMap(strict = false): Map<string, string> {
  const rows = loadLibraryNodes(store.databaseDir)
  if (strict && !rows) throw new Error('SET source playlists unavailable')
  const rootByUuid = new Map<string, string>()
  if (!rows?.length || !store.databaseDir) return rootByUuid

  const pathByUuid = buildLibraryNodePathMap(rows)
  for (const row of rows) {
    if (
      row.nodeType !== 'songList' &&
      row.nodeType !== 'mixtapeList' &&
      row.nodeType !== 'setList'
    ) {
      continue
    }
    const relPath = pathByUuid.get(row.uuid)
    if (!relPath) continue
    rootByUuid.set(row.uuid, path.join(store.databaseDir, relPath))
  }
  return rootByUuid
}

// 同一文件在 SET 中可以出现多次，波形却按来源歌单和文件路径缓存。
// 只读批量元数据，不调用会清理失效缓存的单曲读取接口。
export function readMissingSetWaveformItemIds(
  songs: readonly ISongInfo[],
  existing: readonly { index: number; size: number; mtimeMs: number }[]
): string[] {
  type Entry = { filePath: string; size: number; mtimeMs: number }
  const byRoot = new Map<string, Entry[]>()
  for (const { index, size, mtimeMs } of existing) {
    const { waveformPreviewListRoot: root, filePath } = songs[index]
    if (!root) continue
    const entries = byRoot.get(root) || []
    entries.push({ filePath, size, mtimeMs })
    byRoot.set(root, entries)
  }
  const availability = new Map<string, Map<string, boolean>>()
  for (const [root, entries] of byRoot) {
    availability.set(root, loadWaveformSurfaceAvailabilityByMeta(root, entries))
  }
  const missing: string[] = []
  for (const { index } of existing) {
    const { waveformPreviewListRoot: root, filePath, setItemId } = songs[index]
    const available = root ? availability.get(root)?.get(filePath) : false
    if (available === undefined) throw new Error('SET waveform cache unavailable')
    if (setItemId && !available) missing.push(setItemId)
  }
  return missing
}
