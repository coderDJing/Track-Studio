import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { isSavedSongFilterUuid } from '@renderer/stores/savedSongFilters'
import { isCloudListActive } from '@renderer/utils/activeSongListContext'
import { onMounted, onUnmounted } from 'vue'
import { RendererFilePathSet } from '@renderer/utils/filePathComparison'
import hotkeys, { type KeyHandler } from 'hotkeys-js'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import type { ISongInfo } from '../../../../../../types/globals'
import emitter from '@renderer/utils/mitt'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import {
  NETEASE_DOWNLOADED_UUID,
  getNeteasePlaylistId,
  isNeteasePendingPath,
  isNeteasePlaylistUuid,
  isNeteasePreviewUrl
} from '@shared/netease'
import { canRemoveTracksFromNeteasePlaylist } from '@renderer/utils/neteasePlaylistContext'
import { deleteNeteaseLocalFiles } from '@renderer/utils/neteaseLocalFiles'
import { removeNeteasePlaylistTracks } from '@renderer/utils/neteaseActions'
import { isNeteaseStoreCopyOnlySource } from '@renderer/utils/libraryTransfer'
import { isQqVirtualTrackPath, isQqPlaylistUuid } from '@shared/qqMusic'
import { virtualLibraryRoot } from '@renderer/components/libraryItem/virtualLibraryTree'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { createRepeatSingleClickDeselect } from './repeatSingleClickDeselect'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'

type ClipboardOperation = 'copy' | 'cut'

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

type WaveformPreviewStatePayload = {
  active?: boolean
  song?: ISongInfo | null
}

const windowKeyboardOwners = new Map<ISongsAreaPaneRuntimeState, Map<string, KeyHandler>>()
const boundWindowHotkeys = new Set<string>()
let windowPreviewHotkeysLocked = false

interface UseKeyboardSelectionParams {
  runtime: ReturnType<typeof useRuntimeStore>
  songsAreaState: ISongsAreaPaneRuntimeState
  externalViewportHeight: { value: number }
  scrollToIndex?: (index: number) => void
  scheduleSweepCovers?: () => void
  readOnly?: boolean
  onDeleteSelection?: () => Promise<void>
  onDeleteSavedFilterSelection?: () => Promise<unknown>
}

export function useKeyboardSelection(params: UseKeyboardSelectionParams) {
  const { runtime, songsAreaState, externalViewportHeight } = params
  const isSeparateLibraryActive = () =>
    isCloudListActive() || isQqPlaylistUuid(runtime.songsArea.songListUUID)
  const readOnly = params.readOnly ?? false
  let selectionAnchorKey: string | null = null
  let selectionFocusKey: string | null = null
  const CUT_POLL_INTERVAL_MS = 1500
  const CUT_POLL_TIMEOUT_MS = 2 * 60 * 1000
  let cutPollTimer: ReturnType<typeof setInterval> | null = null
  let cutPollStartAt = 0
  let cutPollInFlight = false
  let pendingCutPaths = new RendererFilePathSet()
  let pendingCutListUUID = ''
  const normalizePath = (p: string | undefined | null) =>
    normalizeFilePathForComparison(
      p,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )

  const isMixtapeViewForState = (state: ISongsAreaPaneRuntimeState) =>
    libraryUtils.getLibraryTreeByUUID(state.songListUUID)?.type === 'mixtapeList'
  const isSetViewForState = (state: ISongsAreaPaneRuntimeState) =>
    libraryUtils.getLibraryTreeByUUID(state.songListUUID)?.type === 'setList'
  const isPlaylistEntryIdentityState = (state: ISongsAreaPaneRuntimeState) =>
    Boolean(state.djPlaylist) ||
    isSavedSongFilterUuid(state.songListUUID) ||
    /^(desktop|usb|serato|traktor|engineDj):/.test(String(state.songListUUID || '').trim())
  const getRowKeyForState = (state: ISongsAreaPaneRuntimeState, song: ISongInfo) =>
    (isMixtapeViewForState(state) || isPlaylistEntryIdentityState(state)) && song.mixtapeItemId
      ? song.mixtapeItemId
      : song.setItemId || song.filePath
  const getRowKey = (song: ISongInfo) => getRowKeyForState(songsAreaState, song)
  const getSelectedKeys = () => songsAreaState.selectedSongFilePath
  const setSelectedKeys = (next: string[]) => {
    songsAreaState.selectedSongFilePath = next
  }
  const { handlePlainRowClickSelection, cancelPendingRepeatSingleClickDeselect } =
    createRepeatSingleClickDeselect({
      getSelectedKeys,
      setSelectedKeys
    })
  const resolveSelectedFilePathsForState = (state: ISongsAreaPaneRuntimeState, keys?: string[]) => {
    const selectedKeys = keys ?? state.selectedSongFilePath
    if (
      !isMixtapeViewForState(state) &&
      !isPlaylistEntryIdentityState(state) &&
      !isSetViewForState(state) &&
      !isSavedSongFilterUuid(state.songListUUID)
    ) {
      return selectedKeys
    }
    const map = new Map<string, string>()
    for (const item of state.songInfoArr) {
      if (item.mixtapeItemId) {
        map.set(item.mixtapeItemId, item.filePath)
      }
      if (item.setItemId) {
        map.set(item.setItemId, item.filePath)
      }
    }
    return selectedKeys
      .map((key) => map.get(key) || key)
      .filter((p) => typeof p === 'string' && p.length > 0)
  }
  const clearPlayingStateIfTouched = (normalizedPathSet: Set<string>) => {
    const touchesCurrentPlaying =
      runtime.playingData.playingSongListUUID === songsAreaState.songListUUID &&
      normalizedPathSet.has(normalizePath(runtime.playingData.playingSong?.filePath))
    if (!touchesCurrentPlaying) return false
    try {
      emitter.emit('waveform-preview:stop', { reason: 'switch' })
    } catch {}
    runtime.playingData.playingSongListUUID = ''
    runtime.playingData.playingSongListData = []
    runtime.playingData.playingSong = null
    return true
  }

  const cancelPendingShiftSelect = () => {}

  const findRowIndexByKey = (state: ISongsAreaPaneRuntimeState, key: string | null | undefined) => {
    if (!key) return -1
    return state.songInfoArr.findIndex((item) => getRowKeyForState(state, item) === key)
  }

  const resolveAnchorIndex = (fallbackIndex?: number): number => {
    const list = songsAreaState.songInfoArr
    if (!list || list.length === 0) return -1
    const anchorIdx = findRowIndexByKey(songsAreaState, selectionAnchorKey)
    if (anchorIdx >= 0) return anchorIdx
    const firstSelected = songsAreaState.selectedSongFilePath[0]
    const firstIdx = findRowIndexByKey(songsAreaState, firstSelected)
    if (firstIdx >= 0) {
      selectionAnchorKey = firstSelected
      return firstIdx
    }
    if (typeof fallbackIndex === 'number' && fallbackIndex >= 0 && fallbackIndex < list.length) {
      selectionAnchorKey = getRowKeyForState(songsAreaState, list[fallbackIndex])
      return fallbackIndex
    }
    if (runtime.playingData.playingSong) {
      const playingKey = getRowKeyForState(songsAreaState, runtime.playingData.playingSong)
      const playingIdx = findRowIndexByKey(songsAreaState, playingKey)
      if (playingIdx >= 0) {
        selectionAnchorKey = playingKey
        return playingIdx
      }
    }
    selectionAnchorKey = getRowKeyForState(songsAreaState, list[0])
    return 0
  }

  const replaceRangeSelection = (anchorIndex: number, targetIndex: number) => {
    const list = songsAreaState.songInfoArr
    if (!list || list.length === 0) return
    const clampedAnchor = Math.max(0, Math.min(list.length - 1, anchorIndex))
    const clampedTarget = Math.max(0, Math.min(list.length - 1, targetIndex))
    const from = Math.min(clampedAnchor, clampedTarget)
    const to = Math.max(clampedAnchor, clampedTarget)
    const nextKeys: string[] = []
    for (let i = from; i <= to; i++) {
      nextKeys.push(getRowKeyForState(songsAreaState, list[i]))
    }
    songsAreaState.selectedSongFilePath.splice(
      0,
      songsAreaState.selectedSongFilePath.length,
      ...nextKeys
    )
    selectionAnchorKey = getRowKeyForState(songsAreaState, list[clampedAnchor])
    selectionFocusKey = getRowKeyForState(songsAreaState, list[clampedTarget])
  }

  const songClick = (event: MouseEvent, song: ISongInfo) => {
    if (runtime.songDragSuppressClickUntilMs > Date.now()) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    runtime.activeMenuUUID = ''
    runtime.focusArea = 'songsArea'
    // 清空歌单列表选中状态
    runtime.selectedPlaylistIds = []
    const rowKey = getRowKey(song)
    if (event.ctrlKey || event.metaKey) {
      cancelPendingRepeatSingleClickDeselect()
      const index = getSelectedKeys().indexOf(rowKey)
      if (index !== -1) {
        songsAreaState.selectedSongFilePath.splice(index, 1)
      } else {
        songsAreaState.selectedSongFilePath.push(rowKey)
      }
      selectionAnchorKey = rowKey
      selectionFocusKey = rowKey
    } else if (event.shiftKey) {
      cancelPendingRepeatSingleClickDeselect()
      const clickSongIndex = findRowIndexByKey(songsAreaState, rowKey)
      if (clickSongIndex < 0) return
      const anchorIndex = resolveAnchorIndex(clickSongIndex)
      replaceRangeSelection(anchorIndex, clickSongIndex)
    } else {
      selectionAnchorKey = rowKey
      selectionFocusKey = rowKey
      handlePlainRowClickSelection(event, rowKey)
    }
  }

  const isEditableElement = (target: Element | null) => {
    if (!target) return false
    const tagName = target.tagName
    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') return true
    return (target as HTMLElement).isContentEditable
  }

  const hasTextSelection = () => {
    const selection = window.getSelection()
    if (!selection) return false
    return selection.toString().length > 0
  }

  const shouldSkipClipboardHotkey = (event?: KeyboardEvent) => {
    if (isEditableElement(document.activeElement)) return true
    if (event?.target && isEditableElement(event.target as Element)) return true
    if (hasTextSelection()) return true
    return false
  }

  const stopCutPolling = () => {
    if (cutPollTimer) {
      clearInterval(cutPollTimer)
      cutPollTimer = null
    }
    cutPollStartAt = 0
    cutPollInFlight = false
    pendingCutPaths.clear()
    pendingCutListUUID = ''
  }

  const pollCutPaths = async () => {
    if (cutPollInFlight || pendingCutPaths.size === 0) return
    if (cutPollStartAt && Date.now() - cutPollStartAt > CUT_POLL_TIMEOUT_MS) {
      stopCutPolling()
      return
    }
    cutPollInFlight = true
    try {
      const paths = Array.from(pendingCutPaths)
      const result = await window.electron.ipcRenderer.invoke('paths:exists', { paths })
      const existingPaths = new Set<string>(
        Array.isArray(result?.existingPaths) ? result.existingPaths : []
      )
      const missingPaths = paths.filter((p) => !existingPaths.has(p))
      if (missingPaths.length > 0) {
        missingPaths.forEach((p) => pendingCutPaths.delete(p))
        const songListPath = pendingCutListUUID
          ? libraryUtils.findDirPathByUuid(pendingCutListUUID)
          : ''
        void window.electron.ipcRenderer
          .invoke(
            'songList:compact-track-numbers',
            songListPath ? { songListPath } : { filePaths: missingPaths }
          )
          .catch(() => {})
        emitter.emit('songsRemoved', {
          listUUID: pendingCutListUUID,
          paths: missingPaths
        })
        if (pendingCutListUUID) {
          emitter.emit('playlistContentChanged', { uuids: [pendingCutListUUID] })
        }
      }
      if (pendingCutPaths.size === 0) {
        stopCutPolling()
      }
    } catch {
      // 轮询异常时不终止，下一轮继续确认
    } finally {
      cutPollInFlight = false
    }
  }

  const startCutPolling = (paths: string[], listUUID: string) => {
    stopCutPolling()
    if (paths.length === 0) return
    pendingCutPaths = new RendererFilePathSet(paths)
    pendingCutListUUID = listUUID
    cutPollStartAt = Date.now()
    cutPollTimer = setInterval(() => {
      void pollCutPaths()
    }, CUT_POLL_INTERVAL_MS)
    void pollCutPaths()
  }

  const writeFilesToClipboard = async (operation: ClipboardOperation, filePaths: string[]) => {
    const result = await window.electron.ipcRenderer.invoke('clipboard:write-files', {
      filePaths,
      operation
    })
    const existingPaths = Array.isArray(result?.existingPaths) ? result.existingPaths : []
    if (result?.success && existingPaths.length > 0) {
      emitter.emit('songsArea/clipboardHint', { action: operation })
      if (operation === 'cut') {
        startCutPolling(existingPaths, songsAreaState.songListUUID)
      }
    }
  }

  const handleWaveformPreviewState = (payload?: WaveformPreviewStatePayload) => {
    windowPreviewHotkeysLocked = Boolean(payload?.active && payload?.song?.filePath)
  }

  let deleteInFlight = false

  async function handleDeleteKey() {
    if (deleteInFlight || isSeparateLibraryActive()) return false
    deleteInFlight = true
    try {
      return await handleDeleteKeyInner()
    } finally {
      deleteInFlight = false
    }
  }

  async function handleDeleteKeyInner() {
    if (isSavedSongFilterUuid(songsAreaState.songListUUID)) {
      if (runtime.focusArea === 'songsArea') {
        await params.onDeleteSavedFilterSelection?.()
      }
      return false
    }
    const activeSongsAreaState = songsAreaState
    const sourceSongListUUID = activeSongsAreaState.songListUUID
    const selectedKeys = [...activeSongsAreaState.selectedSongFilePath]
    if (!selectedKeys.length) return false

    const isInRecycleBin = sourceSongListUUID === RECYCLE_BIN_UUID
    const isExternalView = sourceSongListUUID === EXTERNAL_PLAYLIST_UUID
    if (isExternalView) {
      removeExternalPlaylistSongs(selectedKeys)
      return false
    }
    if (isMixtapeViewForState(activeSongsAreaState)) {
      await window.electron.ipcRenderer.invoke('mixtape:remove', {
        playlistId: activeSongsAreaState.songListUUID,
        itemIds: [...selectedKeys]
      })
      activeSongsAreaState.selectedSongFilePath.length = 0
      emitter.emit('playlistContentChanged', { uuids: [activeSongsAreaState.songListUUID] })
      emitter.emit('songsRemoved', {
        listUUID: activeSongsAreaState.songListUUID,
        itemIds: selectedKeys
      })
      return false
    }
    if (isSetViewForState(activeSongsAreaState)) {
      const itemIds = selectedKeys.filter((key) =>
        activeSongsAreaState.songInfoArr.some((song) => song.setItemId === key)
      )
      if (itemIds.length === 0) return false
      await window.electron.ipcRenderer.invoke('setList:remove-items', itemIds)
      if (activeSongsAreaState.songListUUID === sourceSongListUUID) {
        activeSongsAreaState.selectedSongFilePath.length = 0
      }
      if (
        runtime.playingData.playingSongListUUID === sourceSongListUUID &&
        runtime.playingData.playingSong?.setItemId &&
        itemIds.includes(runtime.playingData.playingSong.setItemId)
      ) {
        runtime.playingData.playingSongListUUID = ''
        runtime.playingData.playingSongListData = []
        runtime.playingData.playingSong = null
      }
      emitter.emit('playlistContentChanged', { uuids: [sourceSongListUUID] })
      emitter.emit('songsRemoved', {
        listUUID: sourceSongListUUID,
        itemIds
      })
      return false
    }

    // 网易云：
    //   - 自建歌单 /「我喜欢的音乐」的 Delete 和右键「从歌单中移除」走同一套确认：
    //     先从歌单拿走，并可选择是否同时删除已下载的本地文件（可记住，设置里可改）；
    //   - 收藏歌单 / 专辑不能改云端列表，Delete 只删已下载缓存；
    //   - 「查看已下载」删的是下载缓存，歌单本身不受影响。
    if (
      isNeteasePlaylistUuid(activeSongsAreaState.songListUUID) ||
      activeSongsAreaState.songListUUID === NETEASE_DOWNLOADED_UUID
    ) {
      const selectedSongs = activeSongsAreaState.songInfoArr.filter((song) =>
        selectedKeys.includes(song.filePath)
      )
      if (
        isNeteasePlaylistUuid(activeSongsAreaState.songListUUID) &&
        canRemoveTracksFromNeteasePlaylist(runtime.libraryTree, activeSongsAreaState.songListUUID)
      ) {
        const songIds = selectedSongs
          .map((song) => String(song.neteaseSongId || ''))
          .filter((id) => id.length > 0)
        if (songIds.length === 0) return false
        await removeNeteasePlaylistTracks({
          playlistId: getNeteasePlaylistId(activeSongsAreaState.songListUUID),
          songIds
        })
        return false
      }
      const ids = selectedSongs
        .filter((song) => song.neteaseDownloaded === true)
        .map((song) => String(song.neteaseSongId || ''))
        .filter((id) => id.length > 0)
      if (ids.length === 0) {
        await confirm({
          title: t('dialog.hint'),
          content: [t('netease.nothingDownloadedToDelete')],
          confirmShow: false
        })
        return false
      }
      await deleteNeteaseLocalFiles(ids)
      return false
    }

    const buildDelSongsPayload = (paths: string[]) => {
      const songListPath = libraryUtils.findDirPathByUuid(sourceSongListUUID)
      if (songListPath) {
        return { filePaths: paths, songListPath }
      }
      return paths
    }
    const requestDeleteSongs = async (paths: string[]) => {
      const summary = await window.electron.ipcRenderer.invoke(
        'delSongsAwaitable',
        buildDelSongsPayload(paths)
      )
      return {
        total: Number(summary?.total || 0),
        success: Number(summary?.success || 0),
        failed: Number(summary?.failed || 0),
        removedPaths: Array.isArray(summary?.removedPaths) ? summary.removedPaths : []
      } as DeleteSummary
    }

    const showDeleteSummaryIfNeeded = async (
      summary: {
        total?: number
        success?: number
        failed?: number
      },
      options?: {
        restoredFailed?: boolean
      }
    ) => {
      const total = Number(summary?.total || 0)
      const success = Number(summary?.success || 0)
      const failed = Number(summary?.failed || 0)
      if (total <= 1 && failed === 0) return
      const content: string[] = []
      content.push(t('recycleBin.deleteSummarySuccess', { count: success }))
      if (failed > 0) {
        content.push(t('recycleBin.deleteSummaryFailed', { count: failed }))
        if (options?.restoredFailed) {
          content.push(t('recycleBin.deleteSummaryRestoredFailed', { count: failed }))
        }
      }
      await confirm({
        title: t('recycleBin.deleteSummaryTitle'),
        content,
        confirmShow: false
      })
    }

    const selectedSnapshot = [...activeSongsAreaState.songInfoArr]
    const resolvedSelectedPaths = resolveSelectedFilePathsForState(
      activeSongsAreaState,
      selectedKeys
    )

    let shouldDelete = true
    if (isInRecycleBin) {
      if (runtime.isProgressing) {
        await confirm({
          title: t('dialog.hint'),
          content: [t('import.waitForTask')],
          confirmShow: false
        })
        return false
      }
      const res = await confirm({
        title: t('common.delete'),
        confirmText: t('recycleBin.permanentlyDelete'),
        content: [t('tracks.confirmDeleteSelected'), t('tracks.deleteHint')],
        confirmOnEnter: false,
        destructive: true
      })
      shouldDelete = res === 'confirm'
      if (shouldDelete && runtime.isProgressing) {
        await confirm({
          title: t('dialog.hint'),
          content: [t('import.waitForTask')],
          confirmShow: false
        })
        return false
      }
    }

    if (shouldDelete && !isSeparateLibraryActive()) {
      let removedPathsForEvent = [...resolvedSelectedPaths]
      const selectedPathSet = new Set(resolvedSelectedPaths.map((item) => normalizePath(item)))
      const optimisticRestoreItems: OptimisticRestoreItem[] = selectedSnapshot
        .map((item, index) => ({ song: { ...item }, index }))
        .filter((item) => selectedPathSet.has(normalizePath(item.song.filePath)))

      clearPlayingStateIfTouched(selectedPathSet)
      emitter.emit('songsArea/optimistic-remove', {
        listUUID: sourceSongListUUID,
        paths: resolvedSelectedPaths
      })

      try {
        let deleteSummary: DeleteSummary
        if (isInRecycleBin) {
          runtime.isProgressing = true
          try {
            const summary = await window.electron.ipcRenderer.invoke(
              'permanentlyDelSongs',
              resolvedSelectedPaths
            )
            deleteSummary = {
              total: Number(summary?.total || 0),
              success: Number(summary?.success || 0),
              failed: Number(summary?.failed || 0),
              removedPaths: Array.isArray(summary?.removedPaths) ? summary.removedPaths : []
            }
          } finally {
            runtime.isProgressing = false
          }
        } else {
          deleteSummary = await requestDeleteSongs(resolvedSelectedPaths)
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
            listUUID: sourceSongListUUID,
            items: failedRestoreItems
          })
        }
        if (isInRecycleBin || Number(deleteSummary.failed || 0) > 0) {
          await showDeleteSummaryIfNeeded(deleteSummary, {
            restoredFailed: failedRestoreItems.length > 0
          })
        }
      } catch {
        if (optimisticRestoreItems.length > 0) {
          emitter.emit('songsArea/optimistic-restore', {
            listUUID: sourceSongListUUID,
            items: optimisticRestoreItems
          })
        }
        await showDeleteSummaryIfNeeded(
          {
            total: resolvedSelectedPaths.length,
            success: 0,
            failed: resolvedSelectedPaths.length
          },
          { restoredFailed: optimisticRestoreItems.length > 0 }
        )
        return false
      }

      const removedNormalizedSet = new Set(removedPathsForEvent.map((item) => normalizePath(item)))
      const firstRemovedIndex = optimisticRestoreItems.reduce(
        (min, item) => Math.min(min, item.index),
        Number.POSITIVE_INFINITY
      )
      const remainingAfterDelete = selectedSnapshot.filter(
        (song) => !removedNormalizedSet.has(normalizePath(song.filePath))
      )
      if (removedPathsForEvent.length > 0) {
        emitter.emit('songsRemoved', {
          listUUID: sourceSongListUUID,
          paths: removedPathsForEvent
        })
      }
      if (activeSongsAreaState.songListUUID === sourceSongListUUID) {
        activeSongsAreaState.selectedSongFilePath.length = 0
        if (Number.isFinite(firstRemovedIndex) && remainingAfterDelete.length > 0) {
          const nextSong =
            remainingAfterDelete[Math.min(firstRemovedIndex, remainingAfterDelete.length - 1)]
          if (nextSong) {
            const nextKey = getRowKeyForState(activeSongsAreaState, nextSong)
            activeSongsAreaState.selectedSongFilePath.push(nextKey)
            selectionAnchorKey = nextKey
            selectionFocusKey = nextKey
          }
        } else {
          selectionAnchorKey = null
          selectionFocusKey = null
        }
      }
      // 兜底：通知库区刷新当前歌单（包含回收站内删除与普通歌单删除）
      try {
        if (sourceSongListUUID) {
          emitter.emit('playlistContentChanged', { uuids: [sourceSongListUUID] })
        }
      } catch {}
    }
    return false
  }

  function getFocusIndex(anchorIndex: number): number {
    const focusIdx = findRowIndexByKey(songsAreaState, selectionFocusKey)
    return focusIdx >= 0 ? focusIdx : anchorIndex
  }

  function handleShiftHome() {
    const anchor = resolveAnchorIndex()
    if (anchor < 0) return false
    replaceRangeSelection(anchor, 0)
    params.scrollToIndex?.(0)
    return false
  }

  function handleShiftEnd() {
    const anchor = resolveAnchorIndex()
    if (anchor < 0) return false
    const target = songsAreaState.songInfoArr.length - 1
    replaceRangeSelection(anchor, target)
    params.scrollToIndex?.(target)
    return false
  }

  function handleShiftPageUp() {
    const anchor = resolveAnchorIndex()
    if (anchor < 0) return false
    const focus = getFocusIndex(anchor)
    const ROW_HEIGHT = 30
    const page = Math.max(1, Math.floor((externalViewportHeight.value || 0) / ROW_HEIGHT) - 1)
    const target = Math.max(0, focus - page)
    replaceRangeSelection(anchor, target)
    params.scrollToIndex?.(target)
    return false
  }

  function handleShiftPageDown() {
    const anchor = resolveAnchorIndex()
    if (anchor < 0) return false
    const focus = getFocusIndex(anchor)
    const ROW_HEIGHT = 30
    const page = Math.max(1, Math.floor((externalViewportHeight.value || 0) / ROW_HEIGHT) - 1)
    const target = Math.min(songsAreaState.songInfoArr.length - 1, focus + page)
    replaceRangeSelection(anchor, target)
    params.scrollToIndex?.(target)
    return false
  }

  onMounted(() => {
    const handlers = new Map<string, KeyHandler>()
    windowKeyboardOwners.set(songsAreaState, handlers)
    const bindHotkey = (keys: string, _scope: string, handler: KeyHandler) => {
      handlers.set(keys, handler)
      if (boundWindowHotkeys.has(keys)) return
      boundWindowHotkeys.add(keys)
      hotkeys(keys, 'windowGlobal', (event, keyEvent) => {
        if (
          event.defaultPrevented ||
          event.isComposing ||
          event.keyCode === 229 ||
          runtime.confirmShow ||
          isCloudListActive()
        ) {
          return
        }
        const activeHandlers = windowKeyboardOwners.get(runtime.songsArea)
        return activeHandlers?.get(keys)?.(event, keyEvent)
      })
    }
    emitter.on('waveform-preview:state', handleWaveformPreviewState)
    bindHotkey('ctrl+a, command+a', 'windowGlobal', () => {
      // 全选只改选区，和波形预览不冲突，试听期间照常可用。

      if (runtime.focusArea === 'library') {
        const virtualRoot = virtualLibraryRoot.value
        const currentLibrary =
          virtualRoot?.dirName === runtime.libraryAreaSelected
            ? virtualRoot
            : runtime.libraryTree.children?.find(
                (lib) => lib.dirName === runtime.libraryAreaSelected
              )
        runtime.selectedPlaylistIds = currentLibrary
          ? libraryUtils.collectSelectableLibraryUuids(currentLibrary, false)
          : []
        return false
      }

      if (runtime.focusArea === 'songsArea') {
        const activeState = runtime.songsAreaPanels.splitEnabled
          ? runtime.songsAreaPanels.panes[runtime.songsAreaPanels.activePane]
          : songsAreaState
        activeState.selectedSongFilePath.length = 0
        for (const item of activeState.songInfoArr) {
          activeState.selectedSongFilePath.push(getRowKeyForState(activeState, item))
        }
        return false
      }

      return
    })
    if (readOnly && params.onDeleteSelection) {
      bindHotkey('delete', 'windowGlobal', (event) => {
        if (runtime.focusArea !== 'songsArea') return
        if (event.repeat || windowPreviewHotkeysLocked) return false
        if (deleteInFlight) return false
        deleteInFlight = true
        void Promise.resolve(params.onDeleteSelection?.()).finally(() => {
          deleteInFlight = false
        })
        return false
      })
    }
    if (!readOnly) {
      bindHotkey('delete', 'windowGlobal', (event) => {
        if (runtime.focusArea !== 'songsArea') return
        if (event.repeat || windowPreviewHotkeysLocked) return false
        void handleDeleteKey()
        return false
      })
    }
    if (!readOnly || isQqPlaylistUuid(songsAreaState.songListUUID)) {
      const clipboardShortcut =
        (operation: ClipboardOperation): KeyHandler =>
        (event) => {
          if (shouldSkipClipboardHotkey(event)) return true
          if (runtime.focusArea !== 'songsArea') return true
          if (windowPreviewHotkeysLocked) return false
          if (operation === 'cut' && isSavedSongFilterUuid(songsAreaState.songListUUID))
            return false
          const selectedKeys = [...songsAreaState.selectedSongFilePath]
          if (selectedKeys.length === 0) return true
          const selectedPaths = resolveSelectedFilePathsForState(songsAreaState, selectedKeys)
          if (selectedPaths.length === 0) return true
          if (selectedPaths.some(isQqVirtualTrackPath)) {
            emitter.emit('songsArea/clipboardHint', {
              message: t('qqMusic.clipboardRequiresDownload')
            })
            return false
          }
          if (
            selectedPaths.some(
              (filePath) => isNeteasePreviewUrl(filePath) || isNeteasePendingPath(filePath)
            )
          ) {
            try {
              emitter.emit('songsArea/clipboardHint', { message: t('netease.streamOnlyDragHint') })
            } catch {}
            return false
          }
          const copyOnly =
            isQqPlaylistUuid(songsAreaState.songListUUID) ||
            isNeteaseStoreCopyOnlySource(songsAreaState.songListUUID)
          void writeFilesToClipboard(copyOnly ? 'copy' : operation, selectedPaths)
          return false
        }
      bindHotkey('ctrl+c, command+c', 'windowGlobal', clipboardShortcut('copy'))
      bindHotkey('ctrl+x, command+x', 'windowGlobal', clipboardShortcut('cut'))
    }
    bindHotkey('shift+home', 'windowGlobal', () => {
      if (runtime.focusArea !== 'songsArea') return
      if (windowPreviewHotkeysLocked) return false
      handleShiftHome()
      return false
    })
    bindHotkey('shift+end', 'windowGlobal', () => {
      if (runtime.focusArea !== 'songsArea') return
      if (windowPreviewHotkeysLocked) return false
      handleShiftEnd()
      return false
    })
    bindHotkey('shift+pageup', 'windowGlobal', () => {
      if (runtime.focusArea !== 'songsArea') return
      if (windowPreviewHotkeysLocked) return false
      handleShiftPageUp()
      return false
    })
    bindHotkey('shift+pagedown', 'windowGlobal', () => {
      if (runtime.focusArea !== 'songsArea') return
      if (windowPreviewHotkeysLocked) return false
      handleShiftPageDown()
      return false
    })
  })

  onUnmounted(() => {
    emitter.off('waveform-preview:state', handleWaveformPreviewState)
    cancelPendingRepeatSingleClickDeselect()
    cancelPendingShiftSelect()
    stopCutPolling()
    windowKeyboardOwners.delete(songsAreaState)
    if (windowKeyboardOwners.size > 0) return
    windowPreviewHotkeysLocked = false
    for (const keys of boundWindowHotkeys) hotkeys.unbind(keys, 'windowGlobal')
    boundWindowHotkeys.clear()
  })

  return {
    songClick,
    cancelPendingRepeatSingleClickDeselect,
    cancelPendingShiftSelect
  }
}
