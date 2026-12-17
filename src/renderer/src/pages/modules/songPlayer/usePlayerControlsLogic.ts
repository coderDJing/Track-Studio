import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { qqCatalog } from '@renderer/utils/qqMusicCatalogView'
import { guardPlayerActions } from '@renderer/utils/activeSongListContext'
import { exportPlayingSong } from './exportPlayingSong'
import { usePlayerQueueNavigation } from './usePlayerQueueNavigation'
import { buildPlayerSongSnapshot as buildSongSnapshot } from './playerSongSnapshot'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

import { ref, nextTick, type Ref } from 'vue'
import { type ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import exportDialog from '@renderer/components/exportDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { WebAudioPlayer } from './webAudioPlayer'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { copySongCueDefinitionsToTargets } from '@renderer/utils/songCueTransfer'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import { appendExternalSongsToSet } from '@renderer/utils/setCustody'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { importQqTracks, exportQqTracks } from '@renderer/utils/qqMusic'
import { isNeteaseStreamSong, parseNeteaseSongId } from '@renderer/utils/neteaseSongs'
import {
  appendNeteaseSongsToSet,
  fulfillNeteasePendingSetSong,
  isNeteasePendingSetSong,
  resolveNeteaseLocalPath
} from '@renderer/utils/neteaseLocalFiles'
import { copyNeteaseSongsToLibrary } from '@renderer/utils/neteaseActions'
import {
  NETEASE_DOWNLOADED_UUID,
  isNeteasePlaylistUuid,
  isNeteasePreviewUrl
} from '@shared/netease'
import { isEditablePioneerUsbSong, deletePioneerUsbSong } from '@renderer/utils/pioneerUsbEditing'
import { usePioneerUsbPlaybackDeletion } from '@renderer/composables/rekordboxDesktop/usePioneerUsbPlaybackDeletion'
import {
  playbackTransferOrigin,
  resolveLibraryTransferActionModeForPlayback,
  type LibraryTransferActionMode,
  type LibraryTransferTarget
} from '@renderer/utils/libraryTransfer'
import { createDelAllAbove } from './usePlayerDeleteAllAbove'
import {
  removePlayingSavedFilterVirtualItem,
  resolvePlaybackChangedPlaylistUuids,
  resolvePlaybackEffectiveSourceUuid
} from './playbackSavedFilterSource'
import { isQqDownloadsPlayback } from '@shared/qqMusic'
import { removeQqPlayerDownloads } from '@renderer/utils/qqMusicSourceActions'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { showDeleteSummaryIfNeeded } from '@renderer/pages/modules/songsArea/composables/songItemContextMenuSummaries'

type DeleteSummary = {
  total?: number
  success?: number
  failed?: number
  removedPaths?: string[]
}

type MixtapeAppendResult = {
  inserted?: number
  skippedNoBpm?: number
}

type MoveSongsToDirSummary = {
  movedEntries: Array<{
    sourcePath: string
    targetPath: string
  }>
  failed: number
}

type OptimisticRestoreItem = {
  song: ISongInfo
  index: number
}

// 定义 usePlayerControls 的参数类型
interface UsePlayerControlsOptions {
  audioPlayer: Ref<WebAudioPlayer | null>
  runtime: ReturnType<typeof useRuntimeStore>
  bpm: Ref<number | string>
  waveformShow: Ref<boolean>
  selectSongListDialogShow: Ref<boolean>
  selectSongListDialogLibraryName: Ref<string>
  selectSongListDialogActionMode: Ref<LibraryTransferActionMode>
  isInternalSongChange: Ref<boolean>
  requestLoadSong: (filePath: string) => void
  setLoadPlayIntent: (play: boolean) => void
  ignoreNextEmptyError: Ref<boolean>
}

export function usePlayerControlsLogic({
  audioPlayer,
  runtime,
  bpm,
  waveformShow,
  selectSongListDialogShow,
  selectSongListDialogLibraryName,
  selectSongListDialogActionMode,
  isInternalSongChange,
  requestLoadSong,
  setLoadPlayIntent,
  ignoreNextEmptyError
}: UsePlayerControlsOptions) {
  const isFileOperationInProgress = ref(false)
  const songToMoveRef = ref<{
    song: ISongInfo
    sourceListUuid: string
    actionMode: LibraryTransferActionMode
  } | null>(null)
  const normalizePath = (p: string | undefined | null) =>
    normalizeFilePathForComparison(
      p,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )
  const isReadOnlyPlaybackSource = () =>
    Boolean(runtime.playingData.playingSong?.qqMusicOrigin) ||
    isExternalDjPlaybackSource(
      runtime.playingData.playingSongListUUID,
      runtime.playingData.playingSong
    )
  /**
   * 网易云歌单里的曲目没有本地文件。导出 / 复制到筛选精选 / 加入 Mixtape
   * 这类必须有真实文件的操作，先把它下到 `.store`，再用真实路径继续。
   */
  const withResolvedNeteasePath = async (song: ISongInfo): Promise<ISongInfo | null> => {
    if (isNeteasePendingSetSong(song)) {
      return await fulfillNeteasePendingSetSong(song)
    }
    const songId = String(song.neteaseSongId || parseNeteaseSongId(song.filePath) || '')
    const localPath = await resolveNeteaseLocalPath(songId)
    if (!localPath) return null
    const fileName = localPath.split(/[/\\]/).pop() || song.fileName
    const ext = fileName.split('.').pop() || ''
    return {
      ...song,
      filePath: localPath,
      fileName,
      fileFormat: ext ? ext.toUpperCase() : song.fileFormat,
      neteaseDownloaded: true
    }
  }
  const isNoBpmSong = (song?: ISongInfo | null) => song?.beatGridStatus === 'no-bpm'
  const buildSongAnalysisSnapshot = (song: ISongInfo) => ({
    key: song.key,
    keyAnalysisAlgorithmVersion: song.keyAnalysisAlgorithmVersion,
    energyScore: song.energyScore,
    energyAlgorithmVersion: song.energyAlgorithmVersion,
    energyAnalysis: song.energyAnalysis,
    hotCues: Array.isArray(song.hotCues) ? song.hotCues.map((cue) => ({ ...cue })) : [],
    memoryCues: Array.isArray(song.memoryCues) ? song.memoryCues.map((cue) => ({ ...cue })) : []
  })
  const buildSongsAreaOptimisticRestoreItems = (
    listUUID: string,
    filePaths: string[]
  ): OptimisticRestoreItem[] => {
    if (!listUUID || runtime.songsArea.songListUUID !== listUUID) return []
    const pathSet = new Set(filePaths.map((item) => normalizePath(item)))
    return runtime.songsArea.songInfoArr
      .map((item, index) => ({ song: { ...item }, index }))
      .filter((item) => pathSet.has(normalizePath(item.song.filePath)))
  }
  const resolvePlaybackAfterRemovingSong = (filePath: string, itemId?: string) => {
    const currentList = [...runtime.playingData.playingSongListData]
    const currentIndex = itemId
      ? currentList.findIndex((song) => (song.setItemId || song.mixtapeItemId || '') === itemId)
      : currentList.findIndex((song) => sameRendererFilePath(song.filePath, filePath))
    if (currentIndex === -1) {
      return {
        nextList: currentList,
        nextSong: null as ISongInfo | null
      }
    }
    const nextList = currentList.filter((_, index) => index !== currentIndex)
    const nextSong =
      nextList.length > 0 ? nextList[Math.min(currentIndex, nextList.length - 1)] || null : null
    return {
      nextList,
      nextSong
    }
  }
  const capturePlaybackTarget = () => {
    const playing = runtime.playingData
    const uuid = playing.playingSongListUUID
    const song = playing.playingSong
    const path = song?.filePath
    const row = song?.setItemId || song?.mixtapeItemId
    return () =>
      playing.playingSongListUUID === uuid &&
      sameRendererFilePath(playing.playingSong?.filePath, path) &&
      (playing.playingSong?.setItemId || playing.playingSong?.mixtapeItemId) === row
  }
  const restorePlaybackAfterDeleteFailure = (payload: {
    listUUID: string
    listData: ISongInfo[]
    song: ISongInfo | null
  }) => {
    if (!payload.song?.filePath) {
      runtime.playingData.playingSongListUUID = payload.listUUID
      runtime.playingData.playingSongListData = payload.listData
      runtime.playingData.playingSong = null
      return
    }
    isInternalSongChange.value = true
    runtime.playingData.playingSongListUUID = payload.listUUID
    runtime.playingData.playingSongListData = payload.listData
    runtime.playingData.playingSong = payload.song
    requestLoadSong(payload.song.filePath)
  }
  const switchPlaybackToSong = (payload: {
    listUUID: string
    listData: ISongInfo[]
    song: ISongInfo
  }) => {
    try {
      emitter.emit('waveform-preview:stop', { reason: 'switch' })
    } catch {}
    runtime.playerReady = false
    runtime.isSwitchingSong = true
    isInternalSongChange.value = true
    runtime.playingData.playingSongListUUID = payload.listUUID
    runtime.playingData.playingSongListData = payload.listData
    runtime.playingData.playingSong = payload.song
    requestLoadSong(payload.song.filePath)
  }
  const clearPlayerStateForDelete = () => {
    try {
      emitter.emit('waveform-preview:stop', { reason: 'switch' })
    } catch {}
    runtime.playerReady = false
    runtime.isSwitchingSong = false
    if (audioPlayer.value) {
      if (audioPlayer.value.isPlaying()) {
        audioPlayer.value.pause()
      }
      ignoreNextEmptyError.value = true
      audioPlayer.value.empty()
    }
    waveformShow.value = false
    bpm.value = ''
    isInternalSongChange.value = true
    runtime.playingData.playingSong = null
  }
  const finalizeDestroyedPlayerState = () => {
    runtime.playingData.playingSongListUUID = ''
    runtime.playingData.playingSongListData = []
  }
  const releasePlayingTrackIfMatches = (paths: readonly string[]) => {
    const currentPath = runtime.playingData.playingSong?.filePath
    if (!currentPath || !paths.length) return
    const currentKey = normalizePath(currentPath)
    if (!paths.some((item) => normalizePath(item) === currentKey)) return
    clearPlayerStateForDelete()
  }
  // 取消长按抑制方案，改由 playerReady 门槛保障
  usePioneerUsbPlaybackDeletion({
    runtime,
    skipMain: () => isFileOperationInProgress.value,
    onMainDeleted: ({ listUUID, nextList, nextSong }) => {
      if (nextSong) switchPlaybackToSong({ listUUID, listData: nextList, song: nextSong })
      else {
        clearPlayerStateForDelete()
        finalizeDestroyedPlayerState()
      }
    }
  })

  const play = () => {
    cancelPendingNavigation()
    if (!audioPlayer.value) return
    if (runtime.isSwitchingSong) {
      setLoadPlayIntent(true)
      return
    }

    try {
      if (!audioPlayer.value.hasSource()) {
        const current = runtime.playingData.playingSong
        if (current && waveformShow.value) requestLoadSong(current.filePath)
        return
      }
      audioPlayer.value.play()
    } catch (error) {
      // 播放出错时静默失败
    }
  }

  const pause = () => {
    cancelPendingNavigation()
    if (runtime.isSwitchingSong) setLoadPlayIntent(false)
    audioPlayer.value?.pause()
  }

  const togglePlayPause = () => {
    if (!audioPlayer.value) return

    try {
      if (audioPlayer.value.isPlaying()) {
        pause()
      } else {
        play()
      }
    } catch (error) {
      audioPlayer.value.pause()
    }
  }

  const {
    fastForward,
    fastBackward,
    nextSong,
    previousSong,
    autoAdvance,
    cancelPendingNavigation
  } = usePlayerQueueNavigation({
    runtime,
    audioPlayer,
    isInternalSongChange,
    requestLoadSong
  })

  const delSong = async (options?: { confirmed?: boolean }) => {
    if (isFileOperationInProgress.value || !runtime.playingData.playingSong) {
      return
    }
    if (runtime.playingData.playingSongListUUID === EXTERNAL_PLAYLIST_UUID) {
      removeExternalPlaylistSongs([runtime.playingData.playingSong.filePath])
      return
    }
    const usbSong = runtime.playingData.playingSong
    if (isQqDownloadsPlayback(runtime.playingData.playingSongListUUID, usbSong))
      return removeQqPlayerDownloads(false)
    if (isEditablePioneerUsbSong(usbSong)) {
      isFileOperationInProgress.value = true
      const listUUID = runtime.playingData.playingSongListUUID
      const playbackAfterDelete = resolvePlaybackAfterRemovingSong(usbSong.filePath)
      try {
        if (!(await deletePioneerUsbSong(usbSong))) return
        if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, usbSong.filePath))
          return
        if (playbackAfterDelete.nextSong?.filePath)
          switchPlaybackToSong({
            listUUID,
            listData: playbackAfterDelete.nextList,
            song: playbackAfterDelete.nextSong
          })
        else clearPlayerStateForDelete()
      } finally {
        isFileOperationInProgress.value = false
      }
      return
    }
    if (isNeteaseStreamSong(runtime.playingData.playingSong)) {
      // 歌单是服务器上的数据，删它没有意义；要删的是本地缓存，走「删除本地文件」
      await confirm({
        title: t('dialog.hint'),
        content: [t('netease.streamOnlyNoFile')],
        confirmShow: false
      })
      return
    }
    if (isReadOnlyPlaybackSource()) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('tracks.readOnlySourceDeleteNotAllowed')],
        confirmShow: false
      })
      return
    }

    try {
      isFileOperationInProgress.value = true
      const filePathToDelete = runtime.playingData.playingSong.filePath
      const currentSongListUUID = runtime.playingData.playingSongListUUID
      const currentPlayingSongSnapshot = runtime.playingData.playingSong
        ? { ...runtime.playingData.playingSong }
        : null
      const currentPlayingListSnapshot = [...runtime.playingData.playingSongListData]
      const targetItemId =
        currentPlayingSongSnapshot?.setItemId || currentPlayingSongSnapshot?.mixtapeItemId || ''
      const playbackAfterDelete = resolvePlaybackAfterRemovingSong(filePathToDelete, targetItemId)
      const stillOriginalTarget = capturePlaybackTarget()
      let stillStaged: (() => boolean) | undefined
      let shouldFinalizeDestroyedPlayerState = false
      let shouldRestorePlaybackAfterFailure = false
      let deleteSucceeded = false

      try {
        const virtualRemove = currentPlayingSongSnapshot
          ? await removePlayingSavedFilterVirtualItem(
              runtime,
              currentSongListUUID,
              currentPlayingSongSnapshot,
              {
                beforeEmit: () => {
                  if (!stillOriginalTarget()) return
                  if (playbackAfterDelete.nextSong?.filePath) {
                    switchPlaybackToSong({
                      listUUID: currentSongListUUID,
                      listData: playbackAfterDelete.nextList,
                      song: playbackAfterDelete.nextSong
                    })
                  } else {
                    clearPlayerStateForDelete()
                    finalizeDestroyedPlayerState()
                  }
                }
              }
            )
          : { handled: false }
        if (virtualRemove.handled) return
        // 检查是否在回收站
        const isInRecycleBin = currentSongListUUID === RECYCLE_BIN_UUID

        let performDelete = false
        let permanently = false

        if (isInRecycleBin) {
          // 在回收站，询问是否彻底删除
          const res = options?.confirmed
            ? 'confirm'
            : await confirm({
                title: t('common.delete'),
                confirmText: t('recycleBin.permanentlyDelete'),
                content: [t('tracks.confirmDeletePlaying'), t('tracks.deleteHint')]
              })
          if (res === 'confirm') {
            performDelete = true
            permanently = true
          }
        } else {
          // 不在回收站，直接移动到回收站
          performDelete = true
          permanently = false
        }

        if (!performDelete || !stillOriginalTarget()) {
          return // 用户取消操作
        }

        const optimisticRestoreItems = buildSongsAreaOptimisticRestoreItems(currentSongListUUID, [
          filePathToDelete
        ])
        if (playbackAfterDelete.nextSong?.filePath) {
          switchPlaybackToSong({
            listUUID: currentSongListUUID,
            listData: playbackAfterDelete.nextList,
            song: playbackAfterDelete.nextSong
          })
        } else {
          clearPlayerStateForDelete()
        }
        shouldRestorePlaybackAfterFailure = true
        emitter.emit('songsArea/optimistic-remove', {
          listUUID: currentSongListUUID,
          paths: [filePathToDelete]
        })

        stillStaged = capturePlaybackTarget()

        // 执行删除操作（移动到回收站或彻底删除）
        let removedPathsForEvent = [filePathToDelete]
        try {
          let deleteSummary: DeleteSummary
          if (permanently) {
            const summary = await window.electron.ipcRenderer.invoke('permanentlyDelSongs', [
              filePathToDelete
            ])
            deleteSummary = {
              total: Number(summary?.total || 0),
              success: Number(summary?.success || 0),
              failed: Number(summary?.failed || 0),
              removedPaths: Array.isArray(summary?.removedPaths) ? summary.removedPaths : []
            }
          } else {
            const effectiveSourceUuid = resolvePlaybackEffectiveSourceUuid(
              currentSongListUUID,
              currentPlayingSongSnapshot
            )
            const songListPath = libraryUtils.findDirPathByUuid(effectiveSourceUuid)
            const payload = songListPath
              ? { filePaths: [filePathToDelete], songListPath }
              : [filePathToDelete]
            const summary = await window.electron.ipcRenderer.invoke('delSongsAwaitable', payload)
            deleteSummary = {
              total: Number(summary?.total || 0),
              success: Number(summary?.success || 0),
              failed: Number(summary?.failed || 0),
              removedPaths: Array.isArray(summary?.removedPaths) ? summary.removedPaths : []
            }
          }
          removedPathsForEvent = deleteSummary.removedPaths || []
          const removedNormalizedSet = new Set(
            removedPathsForEvent.map((item) => normalizePath(item))
          )
          const failedRestoreItems =
            Number(deleteSummary.failed || 0) > 0
              ? optimisticRestoreItems.filter(
                  (item) => !removedNormalizedSet.has(normalizePath(item.song.filePath))
                )
              : []
          if (failedRestoreItems.length > 0) {
            emitter.emit('songsArea/optimistic-restore', {
              listUUID: currentSongListUUID,
              items: failedRestoreItems
            })
          }
          if (Number(deleteSummary.failed || 0) > 0) {
            await showDeleteSummaryIfNeeded(deleteSummary, {
              restoredFailed: failedRestoreItems.length > 0
            })
          }
          deleteSucceeded = Number(deleteSummary.success || 0) > 0
        } catch {
          if (optimisticRestoreItems.length > 0) {
            emitter.emit('songsArea/optimistic-restore', {
              listUUID: currentSongListUUID,
              items: optimisticRestoreItems
            })
          }
          await showDeleteSummaryIfNeeded(
            {
              total: 1,
              success: 0,
              failed: 1
            },
            { restoredFailed: optimisticRestoreItems.length > 0 }
          )
          return
        }

        if (!deleteSucceeded) {
          return
        }

        if (!playbackAfterDelete.nextSong?.filePath) {
          shouldFinalizeDestroyedPlayerState = true
        }
        shouldRestorePlaybackAfterFailure = false

        // 广播删除，保证当前 songsArea 若显示同一歌单可同步移除
        const listUuidAtDeleteStart = currentSongListUUID
        if (removedPathsForEvent.length > 0) {
          emitter.emit('songsRemoved', {
            listUUID: listUuidAtDeleteStart,
            paths: removedPathsForEvent
          })
        }
        const changedUuids = resolvePlaybackChangedPlaylistUuids(
          listUuidAtDeleteStart,
          currentPlayingSongSnapshot,
          [RECYCLE_BIN_UUID]
        )
        emitter.emit('playlistContentChanged', { uuids: changedUuids })

        await nextTick() // 等待 DOM 更新
      } catch (error) {
        console.error(`[delSong] 删除歌曲过程中发生错误 (${filePathToDelete}):`, error)
        ignoreNextEmptyError.value = false
      } finally {
        if (shouldRestorePlaybackAfterFailure && stillStaged?.()) {
          restorePlaybackAfterDeleteFailure({
            listUUID: currentSongListUUID,
            listData: currentPlayingListSnapshot,
            song: currentPlayingSongSnapshot
          })
          shouldRestorePlaybackAfterFailure = false
        }
        if (shouldFinalizeDestroyedPlayerState && stillStaged?.()) {
          finalizeDestroyedPlayerState()
        }
      }
    } finally {
      isFileOperationInProgress.value = false
    }
  }

  const delAllAbove = createDelAllAbove({
    runtime,
    isFileOperationInProgress,
    isReadOnlyPlaybackSource
  })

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
        await importQqTracks(id, [mid], libraryName, undefined, editable)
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

  // 这个函数在 usePlayerControlsLogic 内部使用，不需要导出
  const handleMoveSong = async (
    targetListUuid: string,
    remote?: {
      libraryName: LibraryTransferTarget
      actionMode: LibraryTransferActionMode
    }
  ) => {
    const capturedSongToMove = !remote ? songToMoveRef.value : null
    if (!remote) {
      selectSongListDialogShow.value = false
      songToMoveRef.value = null
    }
    if (isFileOperationInProgress.value) {
      return
    }

    // 使用存储的歌曲信息或当前播放的歌曲
    const moveContext =
      !remote && capturedSongToMove && capturedSongToMove.song
        ? capturedSongToMove
        : runtime.playingData.playingSong
          ? {
              song: runtime.playingData.playingSong,
              sourceListUuid: String(runtime.playingData.playingSongListUUID || ''),
              actionMode:
                remote?.actionMode === 'copy'
                  ? 'copy'
                  : resolveLibraryTransferActionModeForPlayback(
                      runtime.playingData.playingSongListUUID,
                      runtime.playingData.playingSong
                    )
            }
          : null
    if (!moveContext) {
      return
    }
    let sourceSong = moveContext.song
    let songToMove = toIpcCloneablePayload(sourceSong)

    const sourceActionMode = moveContext.actionMode
    const sourceListUuid = moveContext.sourceListUuid
    const effectiveSourceUuid = resolvePlaybackEffectiveSourceUuid(sourceListUuid, sourceSong)
    const readOnlySource = sourceActionMode === 'copy'
    const sourceRequiresVaultCopy = isExternalDjPlaybackSource(sourceListUuid, songToMove)
    const targetNode = libraryUtils.getLibraryTreeByUUID(targetListUuid)
    const sourceNode = libraryUtils.getLibraryTreeByUUID(effectiveSourceUuid)
    const isSetTarget =
      targetNode?.type === 'setList' ||
      (remote?.libraryName ?? selectSongListDialogLibraryName.value) === 'SetLibrary'
    const isMixtapeTarget = targetNode?.type === 'mixtapeList'
    if (
      isSetTarget &&
      targetNode?.type === 'setList' &&
      (isNeteaseStreamSong(sourceSong) ||
        isNeteasePlaylistUuid(sourceListUuid) ||
        sourceListUuid === NETEASE_DOWNLOADED_UUID ||
        isNeteasePreviewUrl(sourceSong.filePath))
    ) {
      isFileOperationInProgress.value = true
      try {
        await appendNeteaseSongsToSet({
          playlistUuid: targetListUuid,
          songs: [sourceSong],
          originPlaylistUuid: sourceListUuid,
          originPathSnapshot: '网易云音乐'
        })
      } finally {
        isFileOperationInProgress.value = false
      }
      return
    }
    if (isNeteaseStreamSong(sourceSong)) {
      isFileOperationInProgress.value = true
      let resolved: ISongInfo | null
      try {
        resolved = await withResolvedNeteasePath(sourceSong)
      } finally {
        isFileOperationInProgress.value = false
      }
      if (!resolved) return
      sourceSong = resolved
      songToMove = toIpcCloneablePayload(sourceSong)
    }

    if (isMixtapeTarget && isNoBpmSong(songToMove)) {
      emitter.emit('songsArea/clipboardHint', {
        message: t('mixtape.noBpmBlocked')
      })
      return
    }

    if (!readOnlySource && targetListUuid === effectiveSourceUuid && !isSetTarget) {
      return
    }

    isFileOperationInProgress.value = true
    const filePathToMove = songToMove.filePath
    const targetDirPath =
      isMixtapeTarget || isSetTarget ? '' : libraryUtils.findDirPathByUuid(targetListUuid)

    if (!isMixtapeTarget && !isSetTarget && !targetDirPath) {
      console.error(
        `[usePlayerControlsLogic] handleMoveSong: 未找到目标目录路径: ${targetListUuid}`
      )
      isFileOperationInProgress.value = false
      return
    }

    try {
      if (isSetTarget) {
        if (sourceRequiresVaultCopy) {
          await appendExternalSongsToSet({
            playlistUuid: targetListUuid,
            items: [
              {
                song: songToMove,
                ...playbackTransferOrigin(sourceListUuid, songToMove)
              }
            ]
          })
          isFileOperationInProgress.value = false
          return
        }
        if (
          targetNode?.type !== 'setList' ||
          (sourceNode &&
            sourceNode.type !== 'songList' &&
            sourceNode.type !== 'mixtapeList' &&
            sourceNode.type !== 'setList')
        ) {
          isFileOperationInProgress.value = false
          return
        }
        await window.electron.ipcRenderer.invoke('setList:append-items', {
          playlistUuid: targetListUuid,
          items: [
            {
              filePath: filePathToMove,
              originPlaylistUuid: effectiveSourceUuid,
              originPathSnapshot: sourceNode
                ? libraryUtils.buildDisplayPathByUuid(effectiveSourceUuid)
                : '',
              analysis: buildSongAnalysisSnapshot(songToMove)
            }
          ]
        })
        emitter.emit('playlistContentChanged', { uuids: [targetListUuid] })
        emitter.emit('setList/itemsChanged', { uuids: [targetListUuid] })
        emitter.emit('songsArea/clipboardHint', {
          message: t('library.addToSet')
        })
        isFileOperationInProgress.value = false
        return
      }

      if (isMixtapeTarget) {
        let mixtapeTargetPath = filePathToMove
        if (sourceRequiresVaultCopy) {
          const copiedTracks = (await window.electron.ipcRenderer.invoke(
            'mixtape:copy-files-to-vault',
            {
              filePaths: [filePathToMove]
            }
          )) as Array<{ sourcePath: string; targetPath: string }>
          mixtapeTargetPath = String(copiedTracks[0]?.targetPath || '').trim()
        }
        const copiedPath = mixtapeTargetPath
        if (!copiedPath) {
          throw new Error('MIXTAPE_COPY_TO_VAULT_FAILED')
        }
        const appendResult = (await window.electron.ipcRenderer.invoke('mixtape:append', {
          playlistId: targetListUuid,
          items: [
            {
              filePath: copiedPath,
              ...playbackTransferOrigin(sourceListUuid, songToMove),
              info: buildSongSnapshot(copiedPath, songToMove)
            }
          ]
        })) as MixtapeAppendResult | null
        const inserted = Math.max(0, Number(appendResult?.inserted || 0))
        const skippedNoBpm = Math.max(0, Number(appendResult?.skippedNoBpm || 0))
        if (inserted <= 0) {
          if (skippedNoBpm > 0) {
            emitter.emit('songsArea/clipboardHint', {
              message: t('mixtape.noBpmBlocked')
            })
          }
          isFileOperationInProgress.value = false
          return
        }
        emitter.emit('playlistContentChanged', { uuids: [targetListUuid] })
        emitter.emit('songsArea/clipboardHint', {
          message: t('mixtape.addedToMixtape', { count: inserted })
        })
        isFileOperationInProgress.value = false
        return
      }

      if (readOnlySource) {
        const copiedPaths = (await window.electron.ipcRenderer.invoke(
          'moveSongsToDir',
          [filePathToMove],
          targetDirPath,
          {
            mode: 'copy',
            curatedArtistNames: [songToMove?.artist || '']
          }
        )) as string[]
        await copySongCueDefinitionsToTargets([
          {
            targetFilePath: copiedPaths[0],
            sourceSong: songToMove
          }
        ])
        emitter.emit('playlistContentChanged', { uuids: [targetListUuid] })
        isFileOperationInProgress.value = false
        return
      }

      const currentList = [...runtime.playingData.playingSongListData]
      const currentIndex = currentList.findIndex((song) =>
        sameRendererFilePath(song.filePath, filePathToMove)
      )

      const nextList = currentList.filter((_, index) => index !== currentIndex)

      // 确定下一首要播放的歌曲
      let nextPlayingSong: ISongInfo | null = null
      if (nextList.length > 0) {
        const nextIndex = Math.min(Math.max(0, currentIndex), nextList.length - 1)
        nextPlayingSong = nextList[nextIndex]
      }

      const playingSongSnapshot = runtime.playingData.playingSong
        ? { ...runtime.playingData.playingSong }
        : null
      const playingListUuidSnapshot = runtime.playingData.playingSongListUUID
      const movingCurrentPlayingSong =
        playingListUuidSnapshot === sourceListUuid &&
        normalizePath(playingSongSnapshot?.filePath) === normalizePath(filePathToMove)
      const optimisticRestoreItems = buildSongsAreaOptimisticRestoreItems(sourceListUuid, [
        filePathToMove
      ])
      let unchangedPlayback: (() => boolean) | undefined
      let moveSucceeded = false

      // 主播放器先切歌，立刻释放被移动歌曲的播放资源；文件移动和缓存迁移随后在后台继续。
      if (movingCurrentPlayingSong) {
        if (nextPlayingSong) {
          switchPlaybackToSong({
            listUUID: sourceListUuid,
            listData: nextList,
            song: nextPlayingSong
          })
        } else {
          clearPlayerStateForDelete()
          finalizeDestroyedPlayerState()
        }
        emitter.emit('songsArea/optimistic-remove', {
          listUUID: sourceListUuid,
          paths: [filePathToMove]
        })
        unchangedPlayback = capturePlaybackTarget()
        await nextTick()
      }

      try {
        const moveSummary = (await window.electron.ipcRenderer.invoke(
          'moveSongsToDir',
          [filePathToMove],
          targetDirPath,
          {
            returnSummary: true,
            curatedArtistNames: [songToMove?.artist || '']
          }
        )) as MoveSongsToDirSummary
        const movedEntry = moveSummary.movedEntries.find(
          (entry) => normalizePath(entry.sourcePath) === normalizePath(filePathToMove)
        )
        if (!movedEntry?.targetPath) {
          throw new Error('moveSongsToDir incomplete')
        }
        moveSucceeded = true
        await copySongCueDefinitionsToTargets([
          {
            targetFilePath: movedEntry.targetPath,
            sourceSong: songToMove
          }
        ])
      } catch (error) {
        if (!moveSucceeded) {
          const sameSession =
            sourceListUuid !== EXTERNAL_PLAYLIST_UUID ||
            runtime.externalPlaylist.songs.some((item) =>
              sameRendererFilePath(item.filePath, filePathToMove)
            )
          const shouldRestorePlayer = sameSession && unchangedPlayback?.()
          if (sameSession && optimisticRestoreItems.length && unchangedPlayback) {
            emitter.emit('songsArea/optimistic-restore', {
              listUUID: sourceListUuid,
              items: optimisticRestoreItems
            })
          }
          const playing = runtime.playingData
          if (
            sameSession &&
            unchangedPlayback &&
            (shouldRestorePlayer || playing.playingSongListUUID === sourceListUuid)
          ) {
            const listData = [...playing.playingSongListData]
            if (!listData.some((item) => sameRendererFilePath(item.filePath, filePathToMove))) {
              listData.splice(Math.max(0, currentIndex), 0, sourceSong)
            }
            if (shouldRestorePlayer) {
              restorePlaybackAfterDeleteFailure({
                listUUID: sourceListUuid,
                listData,
                song: playingSongSnapshot
              })
            } else {
              playing.playingSongListData = listData
            }
          }
          ignoreNextEmptyError.value = false
          throw error
        }
        console.error(
          `[usePlayerControlsLogic] 文件已移动但后续同步失败 (${filePathToMove}):`,
          error
        )
      }

      const playing = runtime.playingData
      if (sourceListUuid === EXTERNAL_PLAYLIST_UUID) {
        removeExternalPlaylistSongs([filePathToMove])
      } else if (playing.playingSongListUUID === sourceListUuid) {
        const current = playing.playingSongListData
        const remaining = current.filter(
          (item) => !sameRendererFilePath(item.filePath, filePathToMove)
        )
        if (remaining.length !== current.length) playing.playingSongListData = remaining
        if (sameRendererFilePath(playing.playingSong?.filePath, filePathToMove)) {
          const index = current.findIndex((item) =>
            sameRendererFilePath(item.filePath, filePathToMove)
          )
          const next = remaining[Math.min(Math.max(0, index), remaining.length - 1)]
          if (next)
            switchPlaybackToSong({ listUUID: sourceListUuid, listData: remaining, song: next })
          else {
            clearPlayerStateForDelete()
            finalizeDestroyedPlayerState()
          }
        }
      }

      // 广播源/目标歌单变化
      emitter.emit('playlistContentChanged', {
        uuids: resolvePlaybackChangedPlaylistUuids(sourceListUuid, sourceSong, [targetListUuid])
      })

      // 广播删除（从源列表移除当前播放歌曲），确保 songsArea 能同步剔除并重建
      try {
        const normalizedPath = normalizePath(filePathToMove)
        emitter.emit('songsRemoved', {
          listUUID: sourceListUuid,
          paths: [normalizedPath]
        })
      } catch {}

      isFileOperationInProgress.value = false
    } catch (error) {
      console.error(
        `[usePlayerControlsLogic] handleMoveSong: 移动歌曲过程中发生错误 (${filePathToMove}):`,
        error
      )
      emitter.emit('songsArea/clipboardHint', {
        message: t('tracks.transferFailed', { name: songToMove.fileName || filePathToMove })
      })
      // 出错时也应该重置标志
      ignoreNextEmptyError.value = false
      isFileOperationInProgress.value = false // 允许后续操作
    }
  }

  const exportTrack = async () => {
    if (!runtime.playingData.playingSong) {
      console.error('无法导出，没有歌曲正在播放。')
      return
    }
    let sourceSong: ISongInfo = runtime.playingData.playingSong
    // 网易云的曲目先落地再导出；源歌单在服务器上，导出后也不可能"删掉"它
    if (sourceSong.qqMusicOrigin) {
      const { id, mid } = sourceSong.qqMusicOrigin
      await exportQqTracks(id, [mid]).catch((error) =>
        confirm({ title: t('dialog.hint'), content: [String(error)], confirmShow: false })
      )
      return
    }
    const streamOnlySource = isNeteaseStreamSong(sourceSong)
    const listUUID = runtime.playingData.playingSongListUUID
    const copyOnly = isReadOnlyPlaybackSource() || streamOnlySource
    if (streamOnlySource) {
      const resolved = await withResolvedNeteasePath(sourceSong)
      if (!resolved) return
      sourceSong = resolved
    }

    // 弹出导出对话框
    const result = await exportDialog({ title: 'tracks.title', forceCopyOnly: copyOnly })
    if (result === 'cancel') return
    try {
      await exportPlayingSong(
        { runtime, audioPlayer, waveformShow, bpm, isInternalSongChange, requestLoadSong },
        sourceSong,
        listUUID,
        result.folderPathVal,
        !copyOnly && result.deleteSongsAfterExport
      )
    } catch (error) {
      console.error('导出曲目时出错:', error)
    }
  }

  return guardPlayerActions(runtime, {
    play,
    pause,
    togglePlayPause,
    fastForward,
    fastBackward,
    nextSong,
    previousSong,
    autoAdvance,
    cancelPendingNavigation,
    releasePlayingTrackIfMatches,
    delSong,
    delAllAbove,
    moveToListLibrary,
    moveToLikeLibrary,
    moveToSetLibrary,
    moveToMixtapeLibrary,
    exportTrack,
    handleMoveSong // 暴露给父组件的 selectSongListDialogConfirm 使用
  })
}
