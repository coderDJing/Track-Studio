import {
  nextTick,
  onUnmounted,
  shallowRef,
  watch,
  toValue,
  type MaybeRefOrGetter,
  type Ref,
  type ShallowRef
} from 'vue'
import emitter from '@renderer/utils/mitt'
import type {
  ISongsAreaPaneRuntimeState,
  SongsAreaPaneKey,
  useRuntimeStore
} from '@renderer/stores/runtime'
import type { ISongInfo, ISongsAreaColumn } from '../../../../../../types/globals'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { clearColumnFilter } from '@renderer/utils/songColumnFilterEdit'

export type FocusSongPayload = {
  pane?: SongsAreaPaneKey | 'pioneer'
  songListUUID?: string
  filePath?: string
  rowKey?: string
  autoPlay?: boolean
  flash?: boolean
  waitForListStabilize?: boolean
  onMiss?: () => void
  stopOnPlaylistChange?: boolean
}

interface UseGlobalSearchFocusParams {
  runtime: ReturnType<typeof useRuntimeStore>
  pane: MaybeRefOrGetter<SongsAreaPaneKey>
  songsAreaState: ISongsAreaPaneRuntimeState
  originalSongInfoArr: ShallowRef<ISongInfo[]>
  columnData: Ref<ISongsAreaColumn[]>
  applyFiltersAndSorting: () => void
  getRowKey: (song: ISongInfo) => string
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void
  songDblClick: (song: ISongInfo) => Promise<void> | void
  onFocusHit?: (rowKey: string) => void
}

const FOCUS_RETRY_INTERVAL_MS = 120
const FOCUS_RETRY_TIMEOUT_MS = 12000
const FOCUS_STABILIZE_MS = 1500

export function useGlobalSearchFocus(params: UseGlobalSearchFocusParams) {
  const {
    runtime,
    pane,
    songsAreaState,
    originalSongInfoArr,
    columnData,
    applyFiltersAndSorting,
    getRowKey,
    scrollToIndex,
    songDblClick,
    onFocusHit
  } = params
  const normalizeSongPath = (value: string | undefined | null) =>
    normalizeFilePathForComparison(
      value,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )

  const pendingFocusPayload = shallowRef<FocusSongPayload | null>(null)
  let focusRetryTimer: ReturnType<typeof setInterval> | null = null
  let focusRetryDeadline = 0
  let focusApplying = false
  let focusHasHit = false
  let focusFlashed = false
  let focusAutoPlayed = false
  let focusLastScrolledIndex = -1
  let focusStabilizeUntil = 0

  const matchesTarget = (song: ISongInfo, targetPath: string, rowKey?: string) =>
    (!targetPath || normalizeSongPath(song.filePath) === targetPath) &&
    (!rowKey || getRowKey(song) === rowKey)

  const clearColumnFiltersForGlobalLocate = () => {
    const hasActiveFilter = columnData.value.some(
      (col) =>
        Boolean(col.filterActive) ||
        Boolean(String(col.filterValue || '').trim()) ||
        Boolean(String(col.filterExcludeValue || '').trim()) ||
        Boolean(col.filterCuratedOnly) ||
        Boolean(col.filterOp) ||
        Boolean(String(col.filterDuration || '').trim()) ||
        Boolean(String(col.filterDurationTo || '').trim()) ||
        Boolean(String(col.filterNumber || '').trim()) ||
        Boolean(String(col.filterNumberTo || '').trim()) ||
        Boolean(String(col.filterDate || '').trim()) ||
        Boolean(String(col.filterDateTo || '').trim()) ||
        Boolean(col.filterDateRelativeDays) ||
        Boolean(col.filterNegated)
    )
    const hasPlaylistSearch = !!songsAreaState.searchQuery.trim()
    if (!hasActiveFilter && !hasPlaylistSearch && !songsAreaState.compatibleKeyOnly) return false
    songsAreaState.searchQuery = ''
    songsAreaState.compatibleKeyOnly = false

    columnData.value = columnData.value.map((col) => clearColumnFilter(col))
    applyFiltersAndSorting()
    return true
  }

  const isCurrent = (payload: FocusSongPayload): boolean =>
    pendingFocusPayload.value === payload &&
    (!payload.songListUUID || payload.songListUUID === songsAreaState.songListUUID)

  const applyFocusSongPayload = async (payload: FocusSongPayload) => {
    if (payload.pane && payload.pane !== toValue(pane)) return false
    const targetPath = normalizeSongPath(payload?.filePath)
    const targetListUUID = String(payload?.songListUUID || '')
    if (!targetPath && !(targetListUUID && payload.pane && payload.rowKey)) return false
    if (targetListUUID && targetListUUID !== songsAreaState.songListUUID) {
      return false
    }
    const findTargetIndex = () =>
      songsAreaState.songInfoArr.findIndex((song) =>
        matchesTarget(song, targetPath, payload.rowKey)
      )
    let targetIndex = findTargetIndex()
    if (
      targetIndex < 0 &&
      originalSongInfoArr.value.some((song) => matchesTarget(song, targetPath, payload.rowKey))
    ) {
      const didClearFilters = clearColumnFiltersForGlobalLocate()
      if (didClearFilters) {
        await nextTick()
        if (!isCurrent(payload)) return false
        targetIndex = findTargetIndex()
      }
    }
    if (targetIndex < 0) {
      return false
    }
    const targetSong = songsAreaState.songInfoArr[targetIndex]
    const rowKey = getRowKey(targetSong)
    if (focusHasHit) {
      if (!songsAreaState.selectedSongFilePath.includes(rowKey)) {
        return true
      }
    } else {
      songsAreaState.selectedSongFilePath = [rowKey]
      await nextTick()
      if (!isCurrent(payload) || !songsAreaState.selectedSongFilePath.includes(rowKey)) return false
    }
    const visibleIndex = findTargetIndex()
    if (visibleIndex < 0) return false
    if (!focusHasHit || visibleIndex !== focusLastScrolledIndex) {
      focusLastScrolledIndex = visibleIndex
      scrollToIndex(visibleIndex)
    }
    if (payload.autoPlay && !focusAutoPlayed) {
      focusAutoPlayed = true
      await songDblClick(targetSong)
      if (!isCurrent(payload)) return false
    }
    if (!focusHasHit) {
      focusHasHit = true
      if (payload.flash && !focusFlashed) {
        focusFlashed = true
        onFocusHit?.(rowKey)
      }
      focusStabilizeUntil =
        payload.waitForListStabilize === false ? 0 : Date.now() + FOCUS_STABILIZE_MS
    }
    if (Date.now() < focusStabilizeUntil) {
      return false
    }
    return true
  }

  const stopFocusRetryLoop = () => {
    if (focusRetryTimer) {
      clearInterval(focusRetryTimer)
      focusRetryTimer = null
    }
  }

  const runPendingFocusAttempt = () => {
    const payload = pendingFocusPayload.value
    if (!payload) {
      stopFocusRetryLoop()
      return
    }
    if (Date.now() > focusRetryDeadline) {
      pendingFocusPayload.value = null
      stopFocusRetryLoop()
      payload.onMiss?.()
      return
    }
    if (focusApplying) return

    focusApplying = true
    void applyFocusSongPayload(payload)
      .then((done) => {
        if (done && pendingFocusPayload.value === payload) {
          pendingFocusPayload.value = null
          stopFocusRetryLoop()
        }
      })
      .catch(() => {
        if (pendingFocusPayload.value === payload) {
          pendingFocusPayload.value = null
          stopFocusRetryLoop()
          payload.onMiss?.()
        }
      })
      .finally(() => {
        focusApplying = false
        if (pendingFocusPayload.value && pendingFocusPayload.value !== payload)
          runPendingFocusAttempt()
      })
  }

  const ensureFocusRetryLoop = () => {
    focusRetryDeadline = Date.now() + FOCUS_RETRY_TIMEOUT_MS
    if (focusRetryTimer) return
    focusRetryTimer = setInterval(runPendingFocusAttempt, FOCUS_RETRY_INTERVAL_MS)
  }

  const handleFocusSongRequest = (payload?: FocusSongPayload) => {
    if (!payload) return
    if (payload.pane && payload.pane !== toValue(pane)) return
    focusHasHit = false
    focusFlashed = false
    focusAutoPlayed = false
    focusLastScrolledIndex = -1
    focusStabilizeUntil = 0
    pendingFocusPayload.value = payload
    ensureFocusRetryLoop()
    runPendingFocusAttempt()
  }

  emitter.on('songsArea/focus-song', handleFocusSongRequest)

  watch(
    () => songsAreaState.songListUUID,
    (next, previous) => {
      const request = pendingFocusPayload.value
      if (request?.stopOnPlaylistChange && previous === request.songListUUID && next !== previous) {
        pendingFocusPayload.value = null
        stopFocusRetryLoop()
      }
    },
    { flush: 'sync' }
  )

  watch(
    () => [
      songsAreaState.songListUUID,
      songsAreaState.songInfoArr.length,
      songsAreaState.songInfoArr
    ],
    () => {
      runPendingFocusAttempt()
    },
    { flush: 'post' }
  )

  onUnmounted(() => {
    emitter.off('songsArea/focus-song', handleFocusSongRequest)
    pendingFocusPayload.value = null
    stopFocusRetryLoop()
  })

  return { focusSong: handleFocusSongRequest }
}
