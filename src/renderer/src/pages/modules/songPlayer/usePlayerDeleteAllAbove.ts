import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { nextTick, onUnmounted, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import {
  NETEASE_DOWNLOADED_UUID,
  getNeteasePlaylistId,
  isNeteasePlaylistUuid
} from '@shared/netease'
import { canRemoveTracksFromNeteasePlaylist } from '@renderer/utils/neteasePlaylistContext'
import { resolvePlaybackDeleteAllAboveTarget } from '@shared/playbackDeleteAllAbove'
import { isSavedSongFilterUuid, useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import { groupSavedFilterPathsBySongListPath } from '@renderer/pages/modules/songsArea/composables/savedFilterContextActions'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { showDeleteSummaryIfNeeded } from '@renderer/pages/modules/songsArea/composables/songItemContextMenuSummaries'
import { deleteNeteaseLocalFiles } from '@renderer/utils/neteaseLocalFiles'
import { removeNeteasePlaylistTracks } from '@renderer/utils/neteaseActions'
import { isQqDownloadsPlayback } from '@shared/qqMusic'
import { removeQqPlayerDownloads } from '@renderer/utils/qqMusicSourceActions'
import { recycleBinErrorMessage } from '@renderer/utils/recycleBinActions'
import { MINI_PLAYER_CHANNELS } from '@shared/miniPlayerWindow'

type DeleteSummary = {
  total?: number
  success?: number
  failed?: number
  removedPaths?: string[]
}

type OptimisticRestoreItem = {
  song: ISongInfo
  index: number
}

type BackgroundPermanentDeleteStart = {
  accepted?: unknown
  jobId?: unknown
}

type BackgroundPermanentDeleteCompletion = {
  jobId?: unknown
  summary?: unknown
}

type PendingBackgroundPermanentDelete = {
  listUUID: string
  restoreItems: OptimisticRestoreItem[]
  removedFromPlayback: ISongInfo[]
}

type DeleteAllAbovePerf = {
  itemCount: number
  optimisticSetupMs: number
  optimisticApplyMs: number
  ipcMs: number
  reconcileMs: number
  totalMs: number
  success: number
  failed: number
}

const DELETE_ALL_ABOVE_IPC_LOG_THRESHOLD_MS = 1_000
const DELETE_ALL_ABOVE_MAIN_THREAD_LOG_THRESHOLD_MS = 100
const roundMs = (value: number) => Math.max(0, Math.round(value * 10) / 10)

const writeDeleteAllAbovePerf = (perf: DeleteAllAbovePerf) => {
  const mainThreadMs = perf.optimisticSetupMs + perf.optimisticApplyMs + perf.reconcileMs
  if (
    perf.ipcMs < DELETE_ALL_ABOVE_IPC_LOG_THRESHOLD_MS &&
    mainThreadMs < DELETE_ALL_ABOVE_MAIN_THREAD_LOG_THRESHOLD_MS
  ) {
    return
  }
  try {
    window.electron.ipcRenderer.send('outputLog', {
      level: 'warn',
      source: 'renderer',
      scope: 'delete-all-above-perf',
      message: `slow operation ${JSON.stringify({
        ...perf,
        mainThreadMs: roundMs(mainThreadMs),
        ipcThresholdMs: DELETE_ALL_ABOVE_IPC_LOG_THRESHOLD_MS,
        mainThreadThresholdMs: DELETE_ALL_ABOVE_MAIN_THREAD_LOG_THRESHOLD_MS
      })}`
    })
  } catch {}
}

export type DelAllAboveOptions = {
  confirmed?: boolean
}

const toDeleteSummary = (summary: unknown): DeleteSummary => {
  const payload = summary && typeof summary === 'object' ? (summary as DeleteSummary) : {}
  return {
    total: Number(payload.total || 0),
    success: Number(payload.success || 0),
    failed: Number(payload.failed || 0),
    removedPaths: Array.isArray(payload.removedPaths) ? payload.removedPaths : []
  }
}

export const resolvePlaybackDeleteAllAboveLibraryType = (
  runtime: ReturnType<typeof useRuntimeStore>,
  listUuid: string,
  playingSong?: ISongInfo | null
): string | undefined => {
  const directType = libraryUtils.getLibraryTreeByUUID(listUuid)?.type
  if (directType) return directType
  if (!isSavedSongFilterUuid(listUuid)) return undefined
  const sourceLibrary = useSavedSongFiltersStore().get(
    runtime.libraryTree.uuid,
    listUuid
  )?.sourceLibrary
  if (sourceLibrary === 'SetLibrary') return 'setList'
  if (sourceLibrary === 'MixtapeLibrary') return 'mixtapeList'
  if (sourceLibrary === 'FilterLibrary' || sourceLibrary === 'CuratedLibrary') return 'songList'
  if (playingSong?.setItemId) return 'setList'
  if (playingSong?.mixtapeItemId) return 'mixtapeList'
  const sourceUuid = String(playingSong?.savedFilterSourceUuid || '').trim()
  return sourceUuid ? libraryUtils.getLibraryTreeByUUID(sourceUuid)?.type : undefined
}

const deleteSavedFilterSongsBySourceGroups = async (
  songs: readonly ISongInfo[]
): Promise<{ summary: DeleteSummary; affectedSourceUuids: string[] }> => {
  const groups = groupSavedFilterPathsBySongListPath([...songs])
  const merged: DeleteSummary = {
    total: 0,
    success: 0,
    failed: 0,
    removedPaths: []
  }
  const affectedSourceUuids = new Set<string>()
  for (const group of groups) {
    if (!group.filePaths.length) continue
    const payload = group.songListPath
      ? {
          filePaths: [...group.filePaths],
          songListPath: group.songListPath,
          diagnosticContext: 'delete-all-above'
        }
      : { filePaths: [...group.filePaths], diagnosticContext: 'delete-all-above' }
    const part = toDeleteSummary(
      await window.electron.ipcRenderer.invoke('delSongsAwaitable', payload)
    )
    merged.total = (merged.total || 0) + Number(part.total || 0)
    merged.success = (merged.success || 0) + Number(part.success || 0)
    merged.failed = (merged.failed || 0) + Number(part.failed || 0)
    if (Array.isArray(part.removedPaths) && part.removedPaths.length > 0) {
      merged.removedPaths!.push(...part.removedPaths)
      for (const uuid of group.sourceUuids) affectedSourceUuids.add(uuid)
    }
  }
  return { summary: merged, affectedSourceUuids: [...affectedSourceUuids] }
}

export const createDelAllAbove = (params: {
  runtime: ReturnType<typeof useRuntimeStore>
  isFileOperationInProgress: Ref<boolean>
  isReadOnlyPlaybackSource: () => boolean
}) => {
  const { runtime, isFileOperationInProgress, isReadOnlyPlaybackSource } = params
  const caseInsensitiveFilePath = isWindowsPathPlatform(
    runtime.setting.platform || runtime.platform
  )
  const normalizePath = (filePath: string | undefined | null) =>
    normalizeFilePathForComparison(filePath, caseInsensitiveFilePath)
  const pendingBackgroundDeletes = new Map<string, PendingBackgroundPermanentDelete>()
  const bufferedBackgroundCompletions = new Map<string, unknown>()

  const reconcileBackgroundPermanentDelete = async (
    jobId: string,
    rawSummary: unknown
  ): Promise<void> => {
    const pending = pendingBackgroundDeletes.get(jobId)
    if (!pending) {
      bufferedBackgroundCompletions.set(jobId, rawSummary)
      return
    }
    pendingBackgroundDeletes.delete(jobId)
    const summary = toDeleteSummary(rawSummary)
    const removedPathSet = new Set(
      (summary.removedPaths || []).map((filePath) => normalizePath(filePath))
    )
    const failedRestoreItems = pending.restoreItems.filter(
      (item) => !removedPathSet.has(normalizePath(item.song.filePath))
    )
    const { playingData } = runtime
    if (playingData.playingSongListUUID === pending.listUUID) {
      const currentList = playingData.playingSongListData
      const currentPaths = new Set(currentList.map((song) => normalizePath(song.filePath)))
      const failedTracks = pending.removedFromPlayback.filter((song) => {
        const key = normalizePath(song.filePath)
        return !removedPathSet.has(key) && !currentPaths.has(key)
      })
      if (failedTracks.length > 0)
        playingData.playingSongListData = [...failedTracks, ...currentList]
    }
    if (failedRestoreItems.length > 0) {
      emitter.emit('songsArea/optimistic-restore', {
        listUUID: pending.listUUID,
        items: failedRestoreItems
      })
    }
    if (Number(summary.success || 0) > 0) {
      emitter.emit('playlistContentChanged', { uuids: [pending.listUUID] })
    }
    if (Number(summary.failed || 0) > 0) {
      await showDeleteSummaryIfNeeded(summary, { restoredFailed: failedRestoreItems.length > 0 })
    }
  }

  const stopListeningForBackgroundDeletes = window.electron.ipcRenderer.on(
    'recycle-bin:background-delete-completed',
    (_event, payload: BackgroundPermanentDeleteCompletion) => {
      const jobId = typeof payload?.jobId === 'string' ? payload.jobId : ''
      if (!jobId) return
      void reconcileBackgroundPermanentDelete(jobId, payload.summary)
    }
  )

  onUnmounted(() => {
    stopListeningForBackgroundDeletes()
    pendingBackgroundDeletes.clear()
    bufferedBackgroundCompletions.clear()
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

  const delAllAbove = async (options?: DelAllAboveOptions) => {
    if (isFileOperationInProgress.value || !runtime.playingData.playingSong) return
    if (
      isQqDownloadsPlayback(
        runtime.playingData.playingSongListUUID,
        runtime.playingData.playingSong
      )
    ) {
      isFileOperationInProgress.value = true
      try {
        await removeQqPlayerDownloads(true)
      } finally {
        isFileOperationInProgress.value = false
      }
      return
    }
    if (isReadOnlyPlaybackSource()) {
      if (!options?.confirmed) {
        await confirm({
          title: t('dialog.hint'),
          content: [t('tracks.readOnlySourceDeleteNotAllowed')],
          confirmShow: false
        })
      }
      return
    }

    const originalPlayingSong = runtime.playingData.playingSong
    const currentSongListUUID = runtime.playingData.playingSongListUUID
    const isSamePlaybackTarget = () =>
      runtime.playingData.playingSongListUUID === currentSongListUUID &&
      runtime.playingData.playingSong !== null &&
      normalizePath(runtime.playingData.playingSong.filePath) ===
        normalizePath(originalPlayingSong.filePath)
    const target = resolvePlaybackDeleteAllAboveTarget({
      listUuid: currentSongListUUID,
      listData: runtime.playingData.playingSongListData,
      playingSong: originalPlayingSong,
      libraryType: resolvePlaybackDeleteAllAboveLibraryType(
        runtime,
        currentSongListUUID,
        originalPlayingSong
      ),
      caseInsensitiveFilePath
    })
    if (!target) return

    const delPaths = target.songs
      .map((item) => item.filePath)
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
    if (delPaths.length === 0) return
    if (currentSongListUUID === EXTERNAL_PLAYLIST_UUID) {
      removeExternalPlaylistSongs(delPaths)
      return
    }

    // 网易云歌单里的「曲目」是服务器数据，本地只有 .store 缓存。
    // 不能走 delSongsAwaitable：那条路按 songListPath 找歌单、也不清 .store 索引。
    // 走 netease:delete-local 才是对的入口——先做 SET 引用保护，再删缓存并刷新视图。
    if (
      isNeteasePlaylistUuid(currentSongListUUID) ||
      currentSongListUUID === NETEASE_DOWNLOADED_UUID
    ) {
      isFileOperationInProgress.value = true
      try {
        if (
          isNeteasePlaylistUuid(currentSongListUUID) &&
          canRemoveTracksFromNeteasePlaylist(runtime.libraryTree, currentSongListUUID)
        ) {
          const songIds = target.songs
            .map((item) => item.neteaseSongId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
          if (songIds.length > 0) {
            await removeNeteasePlaylistTracks({
              playlistId: getNeteasePlaylistId(currentSongListUUID),
              songIds,
              confirm: options?.confirmed !== true
            })
          }
          return
        }
        // 「查看已下载」或不能改的收藏歌单/专辑：只删已下载缓存，歌单本身不受影响。
        const neteaseSongIds = target.songs
          .filter((item) => item.neteaseDownloaded === true)
          .map((item) => item.neteaseSongId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
        if (neteaseSongIds.length > 0) {
          await deleteNeteaseLocalFiles(neteaseSongIds, { confirm: options?.confirmed !== true })
        } else if (runtime.miniPlayerSession?.open) {
          await window.electron.ipcRenderer
            .invoke(MINI_PLAYER_CHANNELS.showOverlay, {
              kind: 'confirm',
              payload: {
                title: t('dialog.hint'),
                content: [t('netease.nothingDownloadedToDelete')],
                confirmShow: false
              }
            })
            .catch(() => {})
        } else {
          await confirm({
            title: t('dialog.hint'),
            content: [t('netease.nothingDownloadedToDelete')],
            confirmShow: false
          })
        }
      } finally {
        isFileOperationInProgress.value = false
      }
      return
    }

    const buildAboveSignature = (songs: ISongInfo[]) =>
      songs.map(
        (song) =>
          `${normalizePath(song.filePath)}\u0000${song.setItemId || ''}\u0000${song.mixtapeItemId || ''}`
      )
    const confirmedSignature = buildAboveSignature(target.songs)
    const isInRecycleBin = currentSongListUUID === RECYCLE_BIN_UUID
    isFileOperationInProgress.value = true
    if (!options?.confirmed) {
      let res: Awaited<ReturnType<typeof confirm>>
      try {
        const content = [t('tracks.confirmDeleteAllAbovePlaying', { count: delPaths.length })]
        if (isInRecycleBin) {
          content.push(t('tracks.confirmDeleteAllAbove'), t('tracks.deleteHint'))
        }
        res = await confirm({
          title: t('common.delete'),
          confirmText: t(
            isInRecycleBin ? 'recycleBin.permanentlyDelete' : 'recycleBin.moveToRecycleBin'
          ),
          content
        })
      } catch (error) {
        isFileOperationInProgress.value = false
        throw error
      }
      if (res !== 'confirm' || !isSamePlaybackTarget()) {
        isFileOperationInProgress.value = false
        return
      }
    }

    const operationStartedAt = performance.now()
    const setupStartedAt = performance.now()
    const currentPlayingListSnapshot = [...runtime.playingData.playingSongListData]
    const currentTarget = resolvePlaybackDeleteAllAboveTarget({
      listUuid: currentSongListUUID,
      listData: currentPlayingListSnapshot,
      playingSong: originalPlayingSong,
      libraryType: resolvePlaybackDeleteAllAboveLibraryType(
        runtime,
        currentSongListUUID,
        originalPlayingSong
      ),
      caseInsensitiveFilePath
    })
    if (!currentTarget) {
      isFileOperationInProgress.value = false
      return
    }
    if (!options?.confirmed) {
      const nextSignature = buildAboveSignature(currentTarget.songs)
      const unchanged =
        nextSignature.length === confirmedSignature.length &&
        nextSignature.every((item, index) => item === confirmedSignature[index])
      if (!unchanged) {
        isFileOperationInProgress.value = false
        await confirm({
          title: t('dialog.hint'),
          content: [t('tracks.deleteAllAboveListChanged')],
          confirmShow: false
        })
        return
      }
    }
    const currentDelPaths = currentTarget.songs
      .map((item) => item.filePath)
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
    if (currentDelPaths.length === 0) {
      isFileOperationInProgress.value = false
      return
    }
    const isSavedFilterPlayback = isSavedSongFilterUuid(currentSongListUUID)
    const remainingList = currentPlayingListSnapshot.slice(currentTarget.playingIndex)
    const optimisticRestoreItems = buildSongsAreaOptimisticRestoreItems(
      currentSongListUUID,
      currentDelPaths
    )
    const optimisticSetupMs = performance.now() - setupStartedAt
    let optimisticApplyMs = 0
    let ipcMs = 0
    let reconcileMs = 0
    let finalSummary: DeleteSummary = {}
    let affectedSavedFilterSourceUuids: string[] = []
    let shouldRestorePlaybackList = true

    try {
      const optimisticApplyStartedAt = performance.now()
      if (runtime.playingData.playingSongListUUID === currentSongListUUID) {
        runtime.playingData.playingSongListData = remainingList
      }
      emitter.emit('songsArea/optimistic-remove', {
        listUUID: currentSongListUUID,
        paths: currentDelPaths
      })
      emitter.emit('songsArea/scrollToTop', { listUUID: currentSongListUUID })
      optimisticApplyMs = performance.now() - optimisticApplyStartedAt

      let deleteSummary: DeleteSummary
      const ipcStartedAt = performance.now()
      try {
        if (isInRecycleBin) {
          const started = (await window.electron.ipcRenderer.invoke(
            'recycleBin:permanently-delete-background',
            [...currentDelPaths]
          )) as BackgroundPermanentDeleteStart
          const jobId = typeof started?.jobId === 'string' ? started.jobId : ''
          if (started?.accepted !== true || !jobId) {
            throw new Error('background permanent delete was not started')
          }
          pendingBackgroundDeletes.set(jobId, {
            listUUID: currentSongListUUID,
            restoreItems: optimisticRestoreItems,
            removedFromPlayback: currentPlayingListSnapshot.slice(0, currentTarget.playingIndex)
          })
          const buffered = bufferedBackgroundCompletions.get(jobId)
          if (buffered !== undefined) {
            bufferedBackgroundCompletions.delete(jobId)
            void reconcileBackgroundPermanentDelete(jobId, buffered)
          }
          // 列表已经乐观移除；真实删除完成后由 completion 消息精确恢复失败项。
          deleteSummary = {
            total: currentDelPaths.length,
            success: currentDelPaths.length,
            failed: 0,
            removedPaths: [...currentDelPaths]
          }
          finalSummary = deleteSummary
          shouldRestorePlaybackList = false
          return
        } else if (isSavedFilterPlayback) {
          const groupedResult = await deleteSavedFilterSongsBySourceGroups(currentTarget.songs)
          deleteSummary = groupedResult.summary
          affectedSavedFilterSourceUuids = groupedResult.affectedSourceUuids
        } else {
          const songListPath = libraryUtils.findDirPathByUuid(currentSongListUUID)
          const payload = songListPath
            ? {
                filePaths: [...currentDelPaths],
                songListPath,
                diagnosticContext: 'delete-all-above'
              }
            : { filePaths: [...currentDelPaths], diagnosticContext: 'delete-all-above' }
          const summary = await window.electron.ipcRenderer.invoke('delSongsAwaitable', payload)
          deleteSummary = toDeleteSummary(summary)
        }
      } finally {
        ipcMs = performance.now() - ipcStartedAt
      }
      finalSummary = deleteSummary

      const reconcileStartedAt = performance.now()
      const removedPathsForEvent = deleteSummary.removedPaths || []
      const removedNormalizedSet = new Set(removedPathsForEvent.map((item) => normalizePath(item)))
      const failedRestoreItems =
        Number(deleteSummary.failed || 0) > 0
          ? optimisticRestoreItems.filter(
              (item) => !removedNormalizedSet.has(normalizePath(item.song.filePath))
            )
          : []
      if (runtime.playingData.playingSongListUUID === currentSongListUUID) {
        runtime.playingData.playingSongListData = currentPlayingListSnapshot.filter(
          (item) => !removedNormalizedSet.has(normalizePath(item.filePath))
        )
      }
      reconcileMs = performance.now() - reconcileStartedAt
      if (failedRestoreItems.length > 0) {
        emitter.emit('songsArea/optimistic-restore', {
          listUUID: currentSongListUUID,
          items: failedRestoreItems
        })
      }
      if (isInRecycleBin || Number(deleteSummary.failed || 0) > 0) {
        await showDeleteSummaryIfNeeded(deleteSummary, {
          restoredFailed: failedRestoreItems.length > 0
        })
      }
      if (Number(deleteSummary.success || 0) <= 0 && removedPathsForEvent.length === 0) {
        if (optimisticRestoreItems.length > 0) {
          emitter.emit('songsArea/optimistic-restore', {
            listUUID: currentSongListUUID,
            items: optimisticRestoreItems
          })
        }
        return
      }
      shouldRestorePlaybackList = false
      if (removedPathsForEvent.length > 0) {
        emitter.emit('songsRemoved', {
          listUUID: currentSongListUUID,
          paths: removedPathsForEvent
        })
      }
      const changedPlaylistUuids = new Set<string>([RECYCLE_BIN_UUID])
      if (isSavedFilterPlayback) {
        for (const uuid of affectedSavedFilterSourceUuids) changedPlaylistUuids.add(uuid)
      } else if (currentSongListUUID) {
        changedPlaylistUuids.add(currentSongListUUID)
      }
      emitter.emit('playlistContentChanged', { uuids: Array.from(changedPlaylistUuids) })
      await nextTick()
    } catch (error) {
      if (optimisticRestoreItems.length > 0) {
        emitter.emit('songsArea/optimistic-restore', {
          listUUID: currentSongListUUID,
          items: optimisticRestoreItems
        })
      }
      await showDeleteSummaryIfNeeded(
        {
          total: currentDelPaths.length,
          success: 0,
          failed: currentDelPaths.length,
          ...(isInRecycleBin ? { error: recycleBinErrorMessage(error) } : {})
        },
        { restoredFailed: optimisticRestoreItems.length > 0 }
      )
    } finally {
      if (
        shouldRestorePlaybackList &&
        runtime.playingData.playingSongListUUID === currentSongListUUID
      ) {
        runtime.playingData.playingSongListData = currentPlayingListSnapshot
      }
      isFileOperationInProgress.value = false
      writeDeleteAllAbovePerf({
        itemCount: currentDelPaths.length,
        optimisticSetupMs: roundMs(optimisticSetupMs),
        optimisticApplyMs: roundMs(optimisticApplyMs),
        ipcMs: roundMs(ipcMs),
        reconcileMs: roundMs(reconcileMs),
        totalMs: roundMs(performance.now() - operationStartedAt),
        success: Number(finalSummary.success || 0),
        failed: Number(finalSummary.failed || 0)
      })
    }
  }

  return delAllAbove
}
