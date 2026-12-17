import type { ISongInfo } from '../../../types/globals'
import libraryUtils from '@renderer/utils/libraryUtils'
import {
  externalDjSourceName,
  isExternalDjPlaybackSource
} from '@renderer/utils/externalDjPlaybackSource'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { t } from './translate'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import { NETEASE_DOWNLOADED_UUID, isNeteasePlaylistUuid } from '@shared/netease'
import { resolvePlaybackEffectiveSourceUuid } from '@renderer/pages/modules/songPlayer/playbackSavedFilterSource'

export type LibraryTransferActionMode = 'move' | 'copy'
export type LibraryTransferTarget =
  'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'

export function playbackTransferOrigin(listUuid: string, song: ISongInfo) {
  if (isExternalDjPlaybackSource(listUuid, song)) {
    const name =
      song.externalSourceName ||
      externalDjSourceName(listUuid, song) ||
      song.pioneerUsbSource?.rootPath ||
      song.pioneerDeviceRootPath ||
      (song.externalSourceKind === 'usb' || listUuid.startsWith('usb:')
        ? 'Pioneer USB'
        : 'rekordbox')
    return { originPathSnapshot: name }
  }
  const uuid = song.mixtapeOriginPlaylistUuid || song.savedFilterSourceUuid || listUuid
  return {
    originPlaylistUuid: uuid || undefined,
    originPathSnapshot:
      song.mixtapeOriginPathSnapshot ||
      song.originalPlaylistPath ||
      (uuid === EXTERNAL_PLAYLIST_UUID
        ? t('library.externalPlaylist')
        : libraryUtils.buildDisplayPathByUuid(uuid))
  }
}

/** 「查看已下载」的文件在 `.store` 里，按草案 9.6 只能复制、不能移动。 */
export const isNeteaseStoreCopyOnlySource = (songListUUID: string): boolean =>
  String(songListUUID || '') === NETEASE_DOWNLOADED_UUID

export const resolveLibraryTransferActionModeForSongList = (
  songListUUID: string
): LibraryTransferActionMode => {
  if (isNeteaseStoreCopyOnlySource(songListUUID)) return 'copy'
  // 网易云歌单是虚拟节点：只复制、不移动，否则会把试听流地址当成磁盘来源搬走。
  if (isNeteasePlaylistUuid(songListUUID) || isQqPlaylistUuid(songListUUID)) return 'copy'
  const node = libraryUtils.getLibraryTreeByUUID(songListUUID)
  if (node?.type === 'mixtapeList' || node?.type === 'setList') return 'copy'
  return 'move'
}

export const resolveLibraryTransferActionModeForPlayback = (
  songListUUID: string,
  song?: ISongInfo | null
): LibraryTransferActionMode => {
  if (isExternalDjPlaybackSource(songListUUID, song || null)) {
    return 'copy'
  }
  if (song?.setItemId || song?.mixtapeItemId) {
    return 'copy'
  }
  return resolveLibraryTransferActionModeForSongList(
    resolvePlaybackEffectiveSourceUuid(songListUUID, song)
  )
}

export const resolveLibraryTransferActionLabelKey = (
  targetLibrary: LibraryTransferTarget,
  actionMode: LibraryTransferActionMode
) => {
  if (targetLibrary === 'MixtapeLibrary') {
    return actionMode === 'copy' ? 'library.addToMixtapeByCopy' : 'library.addToMixtape'
  }
  if (targetLibrary === 'SetLibrary') {
    return 'library.addToSet'
  }
  if (targetLibrary === 'FilterLibrary') {
    return actionMode === 'copy' ? 'library.copyToFilter' : 'library.moveToFilter'
  }
  return actionMode === 'copy' ? 'library.copyToCurated' : 'library.moveToCurated'
}
