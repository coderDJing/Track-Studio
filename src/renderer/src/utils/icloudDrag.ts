import { ICLOUD_DRAG_MIME, parseIcloudDragPayload } from '@shared/icloudLibrary'
import libraryUtils from '@renderer/utils/libraryUtils'
import { openIcloudExport, copyIcloudDropToLocal } from './icloudLibrary'
import {
  isSongCartDrag,
  performSongCartDrop,
  reportSongCartTarget
} from './songCart/songCartDragOut'

export { ICLOUD_DRAG_MIME, parseIcloudDragPayload }

/** 主进程 iCloud 导出只允许筛选库与精选库里的实体歌单文件，前端提前校验避免落放后逐项报错。 */
export function canExportSourceToIcloud(sourceSongListUUID: string, cartOnly = false): boolean {
  if (cartOnly || !sourceSongListUUID) return false
  const node = libraryUtils.getLibraryTreeByUUID(sourceSongListUUID)
  if (node?.type !== 'songList') return false
  const dirPath = (libraryUtils.findDirPathByUuid(sourceSongListUUID) || '').replace(/\\/g, '/')
  return (
    dirPath === 'library/FilterLibrary' ||
    dirPath.startsWith('library/FilterLibrary/') ||
    dirPath === 'library/CuratedLibrary' ||
    dirPath.startsWith('library/CuratedLibrary/')
  )
}

export function dropLocalSongsOnIcloud(
  event: DragEvent,
  fallbackPaths: string[],
  directory?: string,
  rootToken?: string
) {
  const raw = event.dataTransfer?.getData('application/x-song-drag')
  if (!raw || raw.length > 1024 * 1024) return false
  try {
    const value = JSON.parse(raw) as { sourceSongListUUID?: unknown; paths?: unknown }
    if (typeof value.sourceSongListUUID !== 'string' || !value.sourceSongListUUID) return false
    const paths = Array.isArray(value.paths) ? value.paths : fallbackPaths
    if (
      !paths.length ||
      paths.length > 100000 ||
      paths.some((file) => typeof file !== 'string' || !file)
    )
      return false
    event.preventDefault()
    event.stopPropagation()
    if (directory === undefined) openIcloudExport(value.sourceSongListUUID, paths as string[])
    else openIcloudExport(value.sourceSongListUUID, paths as string[], directory, rootToken)
    return true
  } catch {
    return false
  }
}
export function handleIcloudPanelDragOver(
  event: DragEvent,
  sourceSongListUUID: string,
  cartOnly: boolean,
  directory?: string,
  rootToken?: string
) {
  if (isSongCartDrag()) {
    event.stopPropagation()
    reportSongCartTarget(event, { kind: 'icloud', directory, rootToken })
    return
  }
  if (!event.dataTransfer) return
  const allowed =
    event.dataTransfer.types.includes('application/x-song-drag') &&
    canExportSourceToIcloud(sourceSongListUUID, cartOnly)
  event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
}

export function handleIcloudPanelDrop(
  event: DragEvent,
  sourceSongListUUID: string,
  cartOnly: boolean,
  fallbackPaths: string[],
  directory?: string,
  rootToken?: string
) {
  if (isSongCartDrag()) {
    event.preventDefault()
    event.stopPropagation()
    void performSongCartDrop({ kind: 'icloud', directory, rootToken })
    return
  }
  if (!canExportSourceToIcloud(sourceSongListUUID, cartOnly)) return
  dropLocalSongsOnIcloud(event, fallbackPaths, directory, rootToken)
}

export async function dropIcloudOnPlaylist(
  event: DragEvent,
  targetUuid: string,
  targetType: string,
  libraryName: string
) {
  if (!event.dataTransfer?.types.includes(ICLOUD_DRAG_MIME)) return false
  event.preventDefault()
  event.stopPropagation()
  if (targetType !== 'songList' || !['FilterLibrary', 'CuratedLibrary'].includes(libraryName))
    return true
  const payload = parseIcloudDragPayload(event.dataTransfer.getData(ICLOUD_DRAG_MIME))
  if (payload) await copyIcloudDropToLocal(targetUuid, payload)
  return true
}
