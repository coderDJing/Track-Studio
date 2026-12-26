import { ref, type Ref } from 'vue'
import type { ScreeningPosition } from './useScreeningUndo'
import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import { qqCatalog } from '@renderer/utils/qqMusicCatalogView'
import { importQqTracks } from '@renderer/utils/qqMusic'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import { copyNeteaseSongsToLibrary } from '@renderer/utils/neteaseActions'
import {
  NETEASE_DOWNLOADED_UUID,
  isNeteasePlaylistUuid,
  isNeteasePreviewUrl
} from '@shared/netease'
import { t } from '@renderer/utils/translate'
import {
  resolveLibraryTransferActionModeForPlayback,
  type LibraryTransferActionMode,
  type LibraryTransferTarget
} from '@renderer/utils/libraryTransfer'

export type DirectPlayerMove = {
  libraryName: LibraryTransferTarget
  actionMode: LibraryTransferActionMode
  notifyOnMove?: boolean
}

export function usePlayerMoveDialog(
  runtime: ReturnType<typeof useRuntimeStore>,
  selectSongListDialogShow: Ref<boolean>,
  selectSongListDialogLibraryName: Ref<string>,
  selectSongListDialogActionMode: Ref<LibraryTransferActionMode>,
  capturePosition: (song: ISongInfo) => ScreeningPosition | undefined
) {
  const songToMoveRef = ref<{
    song: ISongInfo
    position?: ScreeningPosition
    sourceListUuid: string
    actionMode: LibraryTransferActionMode
  } | null>(null)

  const openSongMoveDialog = async (
    libraryName: LibraryTransferTarget,
    song?: ISongInfo,
    actionMode?: LibraryTransferActionMode
  ) => {
    const targetSong = song || runtime.playingData.playingSong
    if (!targetSong) return
    if (targetSong.qqMusicOrigin) {
      try {
        const { id, mid } = targetSong.qqMusicOrigin
        const editable = qqCatalog.lists.some(
          (p) => p.id === id && (p.kind === 'liked' || p.kind === 'created')
        )
        await importQqTracks(id, [mid], libraryName, undefined, editable, { songs: [targetSong] })
      } catch (error) {
        await confirm({ title: t('qqMusic.import'), content: [String(error)], confirmShow: false })
      }
      return
    }
    const sourceListUuid = String(runtime.playingData.playingSongListUUID || '')
    const isNeteaseSource =
      isNeteasePlaylistUuid(sourceListUuid) ||
      sourceListUuid === NETEASE_DOWNLOADED_UUID ||
      isNeteaseStreamSong(targetSong) ||
      isNeteasePreviewUrl(targetSong.filePath)
    if (isNeteaseSource && (libraryName === 'FilterLibrary' || libraryName === 'CuratedLibrary')) {
      await copyNeteaseSongsToLibrary({
        songs: [targetSong],
        sourcePlaylistUuid: sourceListUuid,
        libraryName
      })
      return
    }
    songToMoveRef.value = {
      song: targetSong,
      sourceListUuid,
      // 选择歌单时播放器可能已经自动切到下一首。保留按 E 时的那首歌和试听位置。
      position:
        libraryName === 'CuratedLibrary' && actionMode !== 'copy'
          ? capturePosition(targetSong)
          : undefined,
      actionMode:
        actionMode === 'copy'
          ? 'copy'
          : resolveLibraryTransferActionModeForPlayback(sourceListUuid, targetSong)
    }
    selectSongListDialogActionMode.value = songToMoveRef.value.actionMode
    selectSongListDialogLibraryName.value = libraryName
    selectSongListDialogShow.value = true
  }

  const moveToListLibrary = (song?: ISongInfo, actionMode?: LibraryTransferActionMode) => {
    openSongMoveDialog('FilterLibrary', song, actionMode)
  }

  const moveToLikeLibrary = (song?: ISongInfo, actionMode?: LibraryTransferActionMode) => {
    openSongMoveDialog('CuratedLibrary', song, actionMode)
  }

  const moveToSetLibrary = (song?: ISongInfo) => {
    openSongMoveDialog('SetLibrary', song)
  }

  const moveToMixtapeLibrary = (song?: ISongInfo) => {
    openSongMoveDialog('MixtapeLibrary', song)
  }

  const takeMoveContext = (direct?: DirectPlayerMove) => {
    const capturedSongToMove = direct ? null : songToMoveRef.value
    if (!direct) {
      selectSongListDialogShow.value = false
      songToMoveRef.value = null
    }

    // 使用存储的歌曲信息或当前播放的歌曲
    return capturedSongToMove?.song
      ? capturedSongToMove
      : runtime.playingData.playingSong
        ? {
            song: runtime.playingData.playingSong,
            position: undefined,
            sourceListUuid: String(runtime.playingData.playingSongListUUID || ''),
            actionMode:
              direct?.actionMode === 'copy'
                ? 'copy'
                : resolveLibraryTransferActionModeForPlayback(
                    runtime.playingData.playingSongListUUID,
                    runtime.playingData.playingSong
                  )
          }
        : null
  }

  return {
    moveToListLibrary,
    moveToLikeLibrary,
    moveToSetLibrary,
    moveToMixtapeLibrary,
    takeMoveContext
  }
}
