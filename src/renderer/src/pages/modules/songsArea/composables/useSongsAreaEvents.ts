import { applySongStructureUpdate, type SongStructureUpdate } from '@shared/songStructureUpdate'
import { onMounted, onUnmounted, watch, markRaw, triggerRef } from 'vue'
import emitter from '@renderer/utils/mitt'
import type { Ref, ShallowRef } from 'vue'
import type { ISongHotCue, ISongInfo, ISongMemoryCue } from '../../../../../../types/globals'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECORDING_LIBRARY_CHANGED_EVENT, RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import {
  patchSongWithTrackAttributeUpdate,
  subscribeTrackAttributesUpdated,
  type TrackAttributeUpdateBroadcastItem
} from '@renderer/utils/trackAttributesEdit'
import { areSongHotCuesEqual, normalizeSongHotCues } from '@shared/hotCues'
import { areSongMemoryCuesEqual, normalizeSongMemoryCues } from '@shared/memoryCues'
import { normalizeSongEnergyScore } from '@shared/songEnergy'
import {
  prepareSongGridPatch,
  type SongGridUpdatePayload,
  type PreparedSongGridPatch
} from './prepareSongGridPatch'
import {
  applyPreparedSongGridPatch,
  attachNeteaseLocalPathIfMissing as attachNeteaseLocalPath,
  findGridPatchForSong,
  patchSongListByGridPatchMap,
  patchSongListByPath,
  songMatchesPath,
  type SongPatchFn
} from './songListPatchHelpers'
import libraryUtils from '@renderer/utils/libraryUtils'
import { isSavedSongFilterUuid, useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import { markGlobalSongSearchDirty } from '@renderer/utils/globalSongSearchEvents'
import type { OpenSongListOptions } from './useSongsLoader'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'

type UserOpenedSongListOptions = {
  forceAnalysisPrompt?: boolean
  source?: string
}

interface UseSongsAreaEventsParams {
  runtime: ReturnType<typeof useRuntimeStore>
  songsAreaState: ISongsAreaPaneRuntimeState
  originalSongInfoArr: ShallowRef<ISongInfo[]>
  applyFiltersAndSorting: () => void
  shouldApplyFiltersAndSortingForSongChange: (fields: string[]) => boolean
  openSongList: (options?: OpenSongListOptions) => Promise<void>
  invalidatePendingSongListLoads: () => void
  scheduleSweepCovers: () => void
  activeWaveformPreviewFilePath?: Ref<string>
  isSongListRequesting?: Ref<boolean>
  // 用户主动打开/切换到某个歌单（首次挂载或点击切换）后触发；
  // 后台刷新（导入/转换/录音库变化等）不会触发，用于决定是否弹框询问分析。
  onUserOpenedSongList?: (
    songListUUID: string,
    options?: UserOpenedSongListOptions
  ) => void | Promise<void>
}

export function useSongsAreaEvents(params: UseSongsAreaEventsParams) {
  const {
    runtime,
    songsAreaState,
    originalSongInfoArr,
    applyFiltersAndSorting,
    shouldApplyFiltersAndSortingForSongChange,
    openSongList,
    invalidatePendingSongListLoads,
    scheduleSweepCovers,
    activeWaveformPreviewFilePath,
    isSongListRequesting,
    onUserOpenedSongList
  } = params
  const normalizePath = (value: string | undefined | null) =>
    normalizeFilePathForComparison(
      value,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )

  const isSupportedPlaylistTrackNumberList = () => {
    const currentListUUID = songsAreaState.songListUUID
    const node = libraryUtils.getLibraryTreeByUUID(currentListUUID)
    if (node?.type === 'setList') return true
    if (node?.type !== 'songList') return false
    const dirPath = String(libraryUtils.findDirPathByUuid(currentListUUID) || '').replace(
      /\\/g,
      '/'
    )
    return (
      dirPath === 'library/FilterLibrary' ||
      dirPath.startsWith('library/FilterLibrary/') ||
      dirPath === 'library/CuratedLibrary' ||
      dirPath.startsWith('library/CuratedLibrary/')
    )
  }

  const renumberPlaylistTrackNumbersIfNeeded = () => {
    if (!isSupportedPlaylistTrackNumberList()) return false
    const isSetView =
      libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type === 'setList'
    const baseSongs = isSetView
      ? [...originalSongInfoArr.value].sort((left, right) => {
          const leftOrder =
            typeof left.playlistTrackNumber === 'number' &&
            Number.isFinite(left.playlistTrackNumber)
              ? left.playlistTrackNumber
              : Number.MAX_SAFE_INTEGER
          const rightOrder =
            typeof right.playlistTrackNumber === 'number' &&
            Number.isFinite(right.playlistTrackNumber)
              ? right.playlistTrackNumber
              : Number.MAX_SAFE_INTEGER
          return leftOrder - rightOrder
        })
      : originalSongInfoArr.value
    const blockCounts = new Map<string, number>()
    if (isSetView) {
      for (const song of baseSongs) {
        if (song.orderBlockId) {
          blockCounts.set(song.orderBlockId, (blockCounts.get(song.orderBlockId) || 0) + 1)
        }
      }
    }
    let changed = false
    const nextSongs = baseSongs.map((song, index) => {
      const nextNumber = index + 1
      const dropOrphanBlock =
        isSetView && song.orderBlockId && (blockCounts.get(song.orderBlockId) || 0) < 2
      if (song.playlistTrackNumber === nextNumber && !dropOrphanBlock) return song
      changed = true
      const nextSong: ISongInfo = {
        ...song,
        playlistTrackNumber: nextNumber
      }
      if (dropOrphanBlock) delete nextSong.orderBlockId
      return nextSong
    })
    if (changed) {
      originalSongInfoArr.value = markRaw(nextSongs)
    }
    return changed
  }

  const syncPlayingSongTrackNumberForCurrentList = () => {
    const currentListUUID = songsAreaState.songListUUID
    if (runtime.playingData.playingSongListUUID !== currentListUUID) return
    runtime.playingData.playingSongListData = songsAreaState.songInfoArr
    const currentPlayingSong = runtime.playingData.playingSong
    if (!currentPlayingSong?.filePath) return
    const isSetView = libraryUtils.getLibraryTreeByUUID(currentListUUID)?.type === 'setList'
    const currentSetItemId = String(currentPlayingSong.setItemId || '').trim()
    const matchedSong = songsAreaState.songInfoArr.find((song) => {
      if (isSetView && currentSetItemId) {
        return String(song.setItemId || '').trim() === currentSetItemId
      }
      return normalizePath(song.filePath) === normalizePath(currentPlayingSong.filePath)
    })
    if (!matchedSong) return
    runtime.playingData.playingSong = {
      ...currentPlayingSong,
      playlistTrackNumber: matchedSong.playlistTrackNumber
    }
  }

  const applyMembershipChange = () => {
    renumberPlaylistTrackNumbersIfNeeded()
    applyFiltersAndSorting()
    syncPlayingSongTrackNumberForCurrentList()
  }

  const stopActiveWaveformPreviewIfRemoved = (
    normalizedRemovedPathSet: Set<string>,
    resumeMainPlayerAfterPreviewStop?: boolean
  ) => {
    const activePreviewPath = normalizePath(activeWaveformPreviewFilePath?.value)
    if (!activePreviewPath || !normalizedRemovedPathSet.has(activePreviewPath)) return

    const currentPlayingPath = normalizePath(runtime.playingData.playingSong?.filePath)
    const currentPlayingRemoved =
      runtime.playingData.playingSongListUUID === songsAreaState.songListUUID &&
      !!currentPlayingPath &&
      normalizedRemovedPathSet.has(currentPlayingPath)

    emitter.emit('waveform-preview:stop', {
      reason: 'switch',
      resumeMain: resumeMainPlayerAfterPreviewStop ?? !currentPlayingRemoved
    })
  }

  const onSongsOptimisticallyRemoved = (payload: {
    listUUID?: string
    paths?: string[]
    resumeMainPlayerAfterPreviewStop?: boolean
  }) => {
    const listUUID = payload?.listUUID
    const currentListUUID = songsAreaState.songListUUID
    if (listUUID && listUUID !== currentListUUID) return
    const pathsToRemove: string[] = Array.isArray(payload?.paths) ? payload.paths : []
    if (!pathsToRemove.length) return
    invalidatePendingSongListLoads()
    const normalizedSet = new Set<string>(
      pathsToRemove.map((p: string) => normalizePath(p)).filter(Boolean)
    )
    const hasIntersection = originalSongInfoArr.value.some((s) =>
      normalizedSet.has(normalizePath(s.filePath))
    )
    if (!hasIntersection) return

    stopActiveWaveformPreviewIfRemoved(normalizedSet, payload?.resumeMainPlayerAfterPreviewStop)

    originalSongInfoArr.value = originalSongInfoArr.value.filter(
      (song) => !normalizedSet.has(normalizePath(song.filePath))
    )
    applyMembershipChange()

    if (runtime.playingData.playingSongListUUID === currentListUUID) {
      runtime.playingData.playingSongListData = songsAreaState.songInfoArr
    }

    songsAreaState.selectedSongFilePath = songsAreaState.selectedSongFilePath.filter(
      (path) => !normalizedSet.has(normalizePath(path))
    )
    scheduleSweepCovers()
  }

  const onSetRemovalRollback = (uuid: string) => {
    if (uuid === songsAreaState.songListUUID) applyFiltersAndSorting()
  }

  const onSongsOptimisticallyRestored = (payload: {
    listUUID?: string
    items?: Array<{ song: ISongInfo; index: number }>
  }) => {
    const listUUID = payload?.listUUID
    const currentListUUID = songsAreaState.songListUUID
    if (listUUID && listUUID !== currentListUUID) return
    const items = Array.isArray(payload?.items) ? payload.items : []
    if (!items.length) return
    invalidatePendingSongListLoads()

    const current = [...originalSongInfoArr.value]
    const existingSet = new Set(current.map((song) => normalizePath(song.filePath)))
    const filteredItems = items
      .filter(
        (item): item is { song: ISongInfo; index: number } =>
          !!item?.song && typeof item.index === 'number' && Number.isFinite(item.index)
      )
      .filter((item) => !existingSet.has(normalizePath(item.song.filePath)))
      .sort((left, right) => left.index - right.index)
    if (!filteredItems.length) return

    const totalLength = current.length + filteredItems.length
    const restoreBuckets = new Map<number, ISongInfo[]>()
    for (const item of filteredItems) {
      const targetIndex = Math.max(0, Math.min(totalLength, Math.floor(item.index)))
      const bucket = restoreBuckets.get(targetIndex) || []
      bucket.push({ ...item.song })
      restoreBuckets.set(targetIndex, bucket)
    }

    const rebuilt: ISongInfo[] = []
    let currentIndex = 0
    for (let index = 0; index < totalLength; index++) {
      const bucket = restoreBuckets.get(index)
      if (bucket?.length) {
        rebuilt.push(...bucket)
        continue
      }
      const currentSong = current[currentIndex]
      if (currentSong) {
        rebuilt.push(currentSong)
        currentIndex += 1
      }
    }
    const trailingBucket = restoreBuckets.get(totalLength)
    if (trailingBucket?.length) {
      rebuilt.push(...trailingBucket)
    }
    while (currentIndex < current.length) {
      rebuilt.push(current[currentIndex])
      currentIndex += 1
    }

    originalSongInfoArr.value = markRaw(rebuilt)
    applyMembershipChange()

    if (runtime.playingData.playingSongListUUID === currentListUUID) {
      runtime.playingData.playingSongListData = songsAreaState.songInfoArr
    }

    scheduleSweepCovers()
  }

  const onSongsFieldsPatched = (payload: {
    listUUID?: string
    items?: Array<{
      absPath?: string
      trackNumber?: number | null
      addedAtMs?: number | null
    }>
  }) => {
    const listUUID = payload?.listUUID
    const currentListUUID = songsAreaState.songListUUID
    if (listUUID && listUUID !== currentListUUID) return
    const items = Array.isArray(payload?.items) ? payload.items : []
    if (!items.length) return

    const patchByPath = new Map<
      string,
      { trackNumber?: number | null; addedAtMs?: number | null }
    >()
    for (const item of items) {
      const key = normalizePath(item.absPath)
      if (!key) continue
      patchByPath.set(key, item)
    }
    if (!patchByPath.size) return

    let changed = false
    let trackChanged = false
    const nextSongs = originalSongInfoArr.value.map((song) => {
      const patch = patchByPath.get(normalizePath(song.filePath))
      if (!patch) return song
      const next = { ...song }
      if ('trackNumber' in patch) {
        const value =
          typeof patch.trackNumber === 'number' && patch.trackNumber > 0
            ? patch.trackNumber
            : undefined
        if (next.playlistTrackNumber !== value) {
          next.playlistTrackNumber = value
          changed = true
          trackChanged = true
        }
      }
      if ('addedAtMs' in patch) {
        const value =
          typeof patch.addedAtMs === 'number' && Number.isFinite(patch.addedAtMs)
            ? patch.addedAtMs
            : undefined
        if (next.addedAtMs !== value) {
          next.addedAtMs = value
          changed = true
        }
      }
      return next
    })
    if (!changed) return

    if (trackChanged) {
      nextSongs.sort((left, right) => {
        const valueA =
          typeof left.playlistTrackNumber === 'number' && Number.isFinite(left.playlistTrackNumber)
            ? left.playlistTrackNumber
            : Number.MAX_SAFE_INTEGER
        const valueB =
          typeof right.playlistTrackNumber === 'number' &&
          Number.isFinite(right.playlistTrackNumber)
            ? right.playlistTrackNumber
            : Number.MAX_SAFE_INTEGER
        return valueA - valueB
      })
    }

    originalSongInfoArr.value = markRaw(nextSongs)
    applyFiltersAndSorting()
    syncPlayingSongTrackNumberForCurrentList()
  }

  const onSongsRemoved = (payload: {
    listUUID?: string
    paths?: string[]
    screeningMovedTo?: string
    itemIds?: string[]
    preservePlaybackForRemovedPaths?: boolean
    resumeMainPlayerAfterPreviewStop?: boolean
  }) => {
    const listUUID = payload?.listUUID
    const itemIds: string[] = Array.isArray(payload?.itemIds) ? payload.itemIds : []
    const currentListUUID = songsAreaState.songListUUID
    const savedFilterSourceLibrary = isSavedSongFilterUuid(currentListUUID)
      ? useSavedSongFiltersStore().get(runtime.libraryTree.uuid, currentListUUID)?.sourceLibrary
      : undefined
    const isSavedMixtapeView = savedFilterSourceLibrary === 'MixtapeLibrary'
    const isSavedSetView = savedFilterSourceLibrary === 'SetLibrary'
    const isMixtapeView =
      libraryUtils.getLibraryTreeByUUID(currentListUUID)?.type === 'mixtapeList' ||
      isSavedMixtapeView
    const isSetView =
      libraryUtils.getLibraryTreeByUUID(currentListUUID)?.type === 'setList' || isSavedSetView
    const resolveItemId = (song: ISongInfo) =>
      isMixtapeView ? song.mixtapeItemId || '' : isSetView ? song.setItemId || '' : ''

    if (itemIds.length > 0) {
      if (!isMixtapeView && !isSetView) return
      if (!isSavedMixtapeView && !isSavedSetView && listUUID && listUUID !== currentListUUID) return
      invalidatePendingSongListLoads()
      const idSet = new Set(itemIds)
      const removedPathSet = new Set(
        originalSongInfoArr.value
          .filter((song) => idSet.has(resolveItemId(song)))
          .map((song) => normalizePath(song.filePath))
          .filter(Boolean)
      )
      const hasIntersection = removedPathSet.size > 0
      if (!hasIntersection) return

      const currentPlayingItemId =
        runtime.playingData.playingSongListUUID === currentListUUID &&
        runtime.playingData.playingSong
          ? resolveItemId(runtime.playingData.playingSong)
          : ''
      const currentPlayingRemoved = !!currentPlayingItemId && idSet.has(currentPlayingItemId)
      stopActiveWaveformPreviewIfRemoved(
        removedPathSet,
        payload?.resumeMainPlayerAfterPreviewStop ?? !currentPlayingRemoved
      )

      originalSongInfoArr.value = originalSongInfoArr.value.filter(
        (song) => !idSet.has(resolveItemId(song))
      )
      if (isSetView) {
        renumberPlaylistTrackNumbersIfNeeded()
      }
      applyFiltersAndSorting()

      if (runtime.playingData.playingSongListUUID === currentListUUID) {
        runtime.playingData.playingSongListData = songsAreaState.songInfoArr
        if (
          runtime.playingData.playingSong &&
          idSet.has(resolveItemId(runtime.playingData.playingSong))
        ) {
          runtime.playingData.playingSong = null
        } else {
          syncPlayingSongTrackNumberForCurrentList()
        }
      }

      songsAreaState.selectedSongFilePath = songsAreaState.selectedSongFilePath.filter(
        (key) => !idSet.has(key)
      )

      scheduleSweepCovers()
      return
    }

    const pathsToRemove: string[] = Array.isArray(payload?.paths) ? payload.paths : []
    if (!pathsToRemove.length) return
    const normalizedSet = new Set<string>(
      pathsToRemove.map((p: string) => normalizePath(p)).filter(Boolean)
    )
    const hasIntersection = originalSongInfoArr.value.some((s) =>
      normalizedSet.has(normalizePath(s.filePath))
    )

    if ((listUUID === currentListUUID && normalizedSet.size > 0) || hasIntersection) {
      invalidatePendingSongListLoads()
    }
    // 任意视图：仅在当前列表与要移除的路径存在交集时才更新，避免误删与不必要重建
    if (!hasIntersection) return

    stopActiveWaveformPreviewIfRemoved(normalizedSet, payload?.resumeMainPlayerAfterPreviewStop)

    // 另一栏的 SET 和 Mixtape 仍然引用这首歌。保留条目、选区和顺序，只更新路径。
    const filePath = payload.screeningMovedTo
    if (filePath && normalizedSet.size === 1 && (isSetView || isMixtapeView)) {
      const fileName = filePath.split(/[\\/]/).pop() || filePath
      const rows = originalSongInfoArr.value
      for (const [index, song] of rows.entries()) {
        if (normalizedSet.has(normalizePath(song.filePath))) {
          rows[index] = { ...song, filePath, fileName }
        }
      }
      triggerRef(originalSongInfoArr)
      applyFiltersAndSorting()
      return
    }

    originalSongInfoArr.value = originalSongInfoArr.value.filter(
      (song) => !normalizedSet.has(normalizePath(song.filePath))
    )

    applyMembershipChange()

    if (runtime.playingData.playingSongListUUID === songsAreaState.songListUUID) {
      runtime.playingData.playingSongListData = songsAreaState.songInfoArr
      if (
        !payload?.preservePlaybackForRemovedPaths &&
        runtime.playingData.playingSong &&
        normalizedSet.has(normalizePath(runtime.playingData.playingSong.filePath))
      ) {
        runtime.playingData.playingSong = null
      }
    }

    songsAreaState.selectedSongFilePath = songsAreaState.selectedSongFilePath.filter(
      (path) => !normalizedSet.has(normalizePath(path))
    )

    scheduleSweepCovers()
  }

  const onSongsMovedByDrag = (
    payload:
      | string[]
      | {
          paths?: string[]
          preservePlaybackForRemovedPaths?: boolean
          resumeMainPlayerAfterPreviewStop?: boolean
        }
  ) => {
    if (libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type === 'mixtapeList') {
      return
    }
    const movedSongPaths = Array.isArray(payload) ? payload : payload?.paths || []
    if (!Array.isArray(movedSongPaths) || movedSongPaths.length === 0) return
    const normalizedMovedSet = new Set(
      movedSongPaths.map((path) => normalizePath(path)).filter(Boolean)
    )
    const hasIntersection = originalSongInfoArr.value.some((song) =>
      normalizedMovedSet.has(normalizePath(song.filePath))
    )
    stopActiveWaveformPreviewIfRemoved(
      normalizedMovedSet,
      Array.isArray(payload) ? undefined : payload?.resumeMainPlayerAfterPreviewStop
    )
    if (!hasIntersection) return
    invalidatePendingSongListLoads()

    originalSongInfoArr.value = originalSongInfoArr.value.filter(
      (song) => !normalizedMovedSet.has(normalizePath(song.filePath))
    )
    applyMembershipChange()
    scheduleSweepCovers()

    if (runtime.playingData.playingSongListUUID === songsAreaState.songListUUID) {
      runtime.playingData.playingSongListData = songsAreaState.songInfoArr
      if (
        !(Array.isArray(payload) ? false : payload?.preservePlaybackForRemovedPaths) &&
        runtime.playingData.playingSong &&
        normalizedMovedSet.has(normalizePath(runtime.playingData.playingSong.filePath))
      ) {
        runtime.playingData.playingSong = null
      }
    }

    songsAreaState.selectedSongFilePath = songsAreaState.selectedSongFilePath.filter(
      (path) => !normalizedMovedSet.has(normalizePath(path))
    )
  }

  const onExternalPlaylistRefresh = ({
    mode,
    changed
  }: {
    mode: 'replace' | 'append' | 'remove'
    changed: ISongInfo[]
  }) => {
    if (songsAreaState.songListUUID !== EXTERNAL_PLAYLIST_UUID) return
    const keys = new Set(changed.map((song) => normalizePath(song.filePath)))
    if (mode === 'remove') {
      const remaining = originalSongInfoArr.value.filter(
        (song) => !keys.has(normalizePath(song.filePath))
      )
      if (remaining.length === originalSongInfoArr.value.length) return
      originalSongInfoArr.value = markRaw(remaining)
      const selected = songsAreaState.selectedSongFilePath
      if (selected.some((path) => keys.has(normalizePath(path)))) {
        songsAreaState.selectedSongFilePath = selected.filter(
          (path) => !keys.has(normalizePath(path))
        )
      }
    } else if (mode === 'append') {
      originalSongInfoArr.value = markRaw([...originalSongInfoArr.value, ...changed])
    } else {
      originalSongInfoArr.value = markRaw([...changed])
      songsAreaState.selectedSongFilePath = []
    }
    applyFiltersAndSorting()
  }

  let keyUpdateScheduled = false
  const scheduleApply = () => {
    if (keyUpdateScheduled) return
    keyUpdateScheduled = true
    requestAnimationFrame(() => {
      keyUpdateScheduled = false
      applyFiltersAndSorting()
    })
  }

  const scheduleApplyIfNeeded = (fields: string[]) => {
    if (!shouldApplyFiltersAndSortingForSongChange(fields)) return
    scheduleApply()
  }

  const attachNeteaseLocalPathIfMissing = (song: ISongInfo, eventFilePath: string) =>
    attachNeteaseLocalPath(song, eventFilePath, normalizePath)

  const patchOriginalSongByPath = (normalizedTargetPath: string, patch: SongPatchFn) => {
    const touched = patchSongListByPath(
      originalSongInfoArr.value,
      normalizedTargetPath,
      patch,
      normalizePath
    )
    if (touched) {
      triggerRef(originalSongInfoArr)
    }
    return touched
  }

  const patchSongsAreaSongByPath = (normalizedTargetPath: string, patch: SongPatchFn) =>
    patchSongListByPath(songsAreaState.songInfoArr, normalizedTargetPath, patch, normalizePath)

  const patchPlayingSongListByPath = (normalizedTargetPath: string, patch: SongPatchFn) => {
    if (runtime.playingData.playingSongListData === songsAreaState.songInfoArr) return false
    return patchSongListByPath(
      runtime.playingData.playingSongListData,
      normalizedTargetPath,
      patch,
      normalizePath
    )
  }

  const patchExternalPlaylistSongByPath = (normalizedTargetPath: string, patch: SongPatchFn) =>
    patchSongListByPath(runtime.externalPlaylist.songs, normalizedTargetPath, patch, normalizePath)

  const patchPlayingSongByPath = (normalizedTargetPath: string, patch: SongPatchFn) => {
    const currentPlayingSong = runtime.playingData.playingSong
    if (!currentPlayingSong) return false
    if (!songMatchesPath(currentPlayingSong, normalizedTargetPath, normalizePath)) return false
    const nextPlayingSong = patch(currentPlayingSong)
    if (nextPlayingSong === currentPlayingSong) return false
    runtime.playingData.playingSong = nextPlayingSong
    return true
  }

  const applySongGridUpdates = (payloads: SongGridUpdatePayload[]) => {
    const preparedPatches = payloads
      .map((payload) => prepareSongGridPatch(payload, normalizePath))
      .filter((patch): patch is PreparedSongGridPatch => patch !== null)
    if (preparedPatches.length === 0) return
    const patchByPath = new Map(
      preparedPatches.map((patch) => [patch.normalizedTargetPath, patch] as const)
    )
    const changedFields = Array.from(
      new Set(
        preparedPatches.flatMap((patch) => [
          patch.hasTimeBasisOffsetMs ? 'timeBasisOffsetMs' : '',
          patch.hasBeatGridMapPayload ? 'beatGridMap' : '',
          patch.hasBeatGridQualityPayload ? 'beatGridQuality' : ''
        ])
      )
    ).filter(Boolean)

    const originalTouched = patchSongListByGridPatchMap(
      originalSongInfoArr.value,
      patchByPath,
      normalizePath
    )
    if (originalTouched) {
      triggerRef(originalSongInfoArr)
      scheduleApplyIfNeeded(changedFields)
    }
    patchSongListByGridPatchMap(songsAreaState.songInfoArr, patchByPath, normalizePath)

    const currentPlayingSong = runtime.playingData.playingSong
    if (currentPlayingSong) {
      const patch = findGridPatchForSong(currentPlayingSong, patchByPath, normalizePath)
      if (patch) {
        const nextPlayingSong = applyPreparedSongGridPatch(currentPlayingSong, patch, normalizePath)
        if (nextPlayingSong !== currentPlayingSong) {
          runtime.playingData.playingSong = nextPlayingSong
        }
      }
    }
    if (runtime.playingData.playingSongListData !== songsAreaState.songInfoArr) {
      patchSongListByGridPatchMap(
        runtime.playingData.playingSongListData,
        patchByPath,
        normalizePath
      )
    }
    patchSongListByGridPatchMap(runtime.externalPlaylist.songs, patchByPath, normalizePath)
  }

  const onSongKeyUpdated = (_e: unknown, payload: { filePath?: string; keyText?: string }) => {
    const filePath = payload?.filePath
    const keyText = payload?.keyText
    if (!filePath || typeof keyText !== 'string') return
    const normalizedTargetPath = normalizePath(filePath)

    const applyKeyPatch = (song: ISongInfo): ISongInfo => {
      const next =
        song.key === keyText
          ? song
          : {
              ...song,
              key: keyText
            }
      return attachNeteaseLocalPathIfMissing(next, filePath)
    }

    if (patchOriginalSongByPath(normalizedTargetPath, applyKeyPatch)) {
      scheduleApplyIfNeeded(['key'])
    }

    patchSongsAreaSongByPath(normalizedTargetPath, applyKeyPatch)
    patchPlayingSongByPath(normalizedTargetPath, applyKeyPatch)
    patchPlayingSongListByPath(normalizedTargetPath, applyKeyPatch)
    patchExternalPlaylistSongByPath(normalizedTargetPath, applyKeyPatch)
  }

  const onSongEnergyUpdated = (
    _e: unknown,
    payload: {
      filePath?: string
      energyScore?: number
      energyAlgorithmVersion?: number
      energyAnalysis?: ISongInfo['energyAnalysis']
    }
  ) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath : ''
    const energyScore = normalizeSongEnergyScore(payload?.energyScore)
    if (!filePath || energyScore === undefined) return
    const normalizedTargetPath = normalizePath(filePath)
    const rawEnergyAlgorithmVersion = payload?.energyAlgorithmVersion
    const energyAlgorithmVersion =
      typeof rawEnergyAlgorithmVersion === 'number' &&
      Number.isFinite(rawEnergyAlgorithmVersion) &&
      rawEnergyAlgorithmVersion > 0
        ? Math.floor(rawEnergyAlgorithmVersion)
        : undefined
    const energyAnalysis = payload?.energyAnalysis

    const applyEnergyPatch = (song: ISongInfo): ISongInfo => {
      if (
        song.energyScore === energyScore &&
        (energyAlgorithmVersion === undefined ||
          song.energyAlgorithmVersion === energyAlgorithmVersion) &&
        JSON.stringify(song.energyAnalysis || null) === JSON.stringify(energyAnalysis || null)
      ) {
        return song
      }
      return attachNeteaseLocalPathIfMissing(
        {
          ...song,
          energyScore,
          energyAlgorithmVersion: energyAlgorithmVersion ?? song.energyAlgorithmVersion,
          energyAnalysis
        },
        filePath
      )
    }

    const changedFields = [
      'energyScore',
      energyAlgorithmVersion !== undefined ? 'energyAlgorithmVersion' : '',
      energyAnalysis !== undefined ? 'energyAnalysis' : ''
    ].filter(Boolean)

    if (patchOriginalSongByPath(normalizedTargetPath, applyEnergyPatch)) {
      scheduleApplyIfNeeded(changedFields)
    }

    patchSongsAreaSongByPath(normalizedTargetPath, applyEnergyPatch)
    patchPlayingSongByPath(normalizedTargetPath, applyEnergyPatch)
    patchPlayingSongListByPath(normalizedTargetPath, applyEnergyPatch)
    patchExternalPlaylistSongByPath(normalizedTargetPath, applyEnergyPatch)
  }

  const onSongStructureUpdated = (_e: unknown, payload: SongStructureUpdate) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath : ''
    if (!filePath) return
    const normalizedTargetPath = normalizePath(filePath)
    const applyStructurePatch = (song: ISongInfo): ISongInfo => {
      const next = applySongStructureUpdate(song, payload)
      return next === song ? song : attachNeteaseLocalPathIfMissing(next, filePath)
    }

    if (patchOriginalSongByPath(normalizedTargetPath, applyStructurePatch)) {
      scheduleApplyIfNeeded(['songStructure'])
    }

    patchSongsAreaSongByPath(normalizedTargetPath, applyStructurePatch)
    patchPlayingSongByPath(normalizedTargetPath, applyStructurePatch)
    patchPlayingSongListByPath(normalizedTargetPath, applyStructurePatch)
    patchExternalPlaylistSongByPath(normalizedTargetPath, applyStructurePatch)
  }

  const onSongGridUpdated = (_e: unknown, payload: SongGridUpdatePayload) => {
    applySongGridUpdates([payload])
  }

  const onSongGridBatchUpdated = (_e: unknown, payloads: SongGridUpdatePayload[]) => {
    if (!Array.isArray(payloads)) return
    applySongGridUpdates(payloads)
  }

  const patchCueTargets = (
    path: string,
    field: 'hotCues' | 'memoryCues',
    patch: SongPatchFn,
    setItemId?: string
  ) => {
    const patchList = (songs: ISongInfo[]) =>
      patchSongListByPath(songs, path, patch, normalizePath, setItemId)
    if (patchList(originalSongInfoArr.value)) {
      triggerRef(originalSongInfoArr)
      scheduleApplyIfNeeded([field])
    }
    patchList(songsAreaState.songInfoArr)
    patchPlayingSongByPath(path, patch)
    if (runtime.playingData.playingSongListData !== songsAreaState.songInfoArr)
      patchList(runtime.playingData.playingSongListData)
    if (!setItemId) patchExternalPlaylistSongByPath(path, patch)
  }

  const onSongHotCuesUpdated = (
    _e: unknown,
    payload: {
      filePath?: string
      setItemId?: string
      hotCues?: ISongHotCue[]
    }
  ) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath : ''
    if (!filePath) return
    const normalizedTargetPath = normalizePath(filePath)
    const normalizedHotCues = normalizeSongHotCues(payload?.hotCues)

    const applyHotCuePatch = (song: ISongInfo): ISongInfo => {
      if (song.setItemId !== payload.setItemId) return song
      if (areSongHotCuesEqual(song.hotCues, normalizedHotCues)) return song
      return {
        ...song,
        hotCues: normalizedHotCues
      }
    }

    patchCueTargets(normalizedTargetPath, 'hotCues', applyHotCuePatch, payload.setItemId)
  }

  const onSongMemoryCuesUpdated = (
    _e: unknown,
    payload: {
      filePath?: string
      setItemId?: string
      memoryCues?: ISongMemoryCue[]
    }
  ) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath : ''
    if (!filePath) return
    const normalizedTargetPath = normalizePath(filePath)
    const normalizedMemoryCues = normalizeSongMemoryCues(payload?.memoryCues)

    const applyMemoryCuePatch = (song: ISongInfo): ISongInfo => {
      if (song.setItemId !== payload.setItemId) return song
      if (areSongMemoryCuesEqual(song.memoryCues, normalizedMemoryCues)) return song
      return {
        ...song,
        memoryCues: normalizedMemoryCues
      }
    }

    patchCueTargets(normalizedTargetPath, 'memoryCues', applyMemoryCuePatch, payload.setItemId)
  }

  const applyTrackAttributeUpdates = (updates: TrackAttributeUpdateBroadcastItem[]) => {
    const changedFields = new Set<string>()
    let anyOriginalTouched = false
    for (const update of updates) {
      if (update.usbScope?.source) continue
      const filePath = typeof update.filePath === 'string' ? update.filePath.trim() : ''
      if (!filePath) continue
      const normalizedTargetPath = normalizePath(filePath)
      const applyPatch = (song: ISongInfo): ISongInfo =>
        patchSongWithTrackAttributeUpdate(song, update)
      if (patchOriginalSongByPath(normalizedTargetPath, applyPatch)) {
        anyOriginalTouched = true
        if (update.rating !== undefined) changedFields.add('rating')
        if (update.colorId !== undefined) {
          changedFields.add('color')
          changedFields.add('colorId')
        }
      }
      patchSongsAreaSongByPath(normalizedTargetPath, applyPatch)
      patchPlayingSongByPath(normalizedTargetPath, applyPatch)
      patchPlayingSongListByPath(normalizedTargetPath, applyPatch)
      patchExternalPlaylistSongByPath(normalizedTargetPath, applyPatch)
    }
    if (anyOriginalTouched && changedFields.size > 0) {
      scheduleApplyIfNeeded([...changedFields])
    }
  }
  let unsubscribeTrackAttributes: (() => void) | null = null

  let importRefreshTimer: ReturnType<typeof setTimeout> | undefined
  let importRefreshRevision = 0
  const cancelImportRefresh = () => {
    ++importRefreshRevision
    if (importRefreshTimer) clearTimeout(importRefreshTimer)
    importRefreshTimer = undefined
  }
  watch(
    [
      () => runtime.setting.databaseUrl,
      () => runtime.libraryTree.uuid,
      () => songsAreaState.songListUUID
    ],
    cancelImportRefresh,
    { flush: 'sync' }
  )
  const onImportFinished = (_event: unknown, songListUUID: string, summary: unknown) => {
    if (summary && typeof summary === 'object' && 'error' in summary) {
      if (runtime.openSongListAfterImportUUID === songListUUID) {
        runtime.openSongListAfterImportUUID = ''
      }
      return
    }
    try {
      emitter.emit('playlistContentChanged', { uuids: [songListUUID] })
    } catch {}
    if (runtime.openSongListAfterImportUUID === songListUUID) {
      runtime.openSongListAfterImportUUID = ''
      if (!songsAreaState.songListUUID) {
        songsAreaState.songListUUID = songListUUID
      }
      return
    }
    if (songListUUID === songsAreaState.songListUUID) {
      cancelImportRefresh()
      const revision = importRefreshRevision
      const refreshAfterImport = () => {
        importRefreshTimer = undefined
        if (revision !== importRefreshRevision) return
        if (isSongListRequesting?.value) {
          importRefreshTimer = setTimeout(refreshAfterImport, 200)
          return
        }
        void openSongList({
          waitForFreshAnalysisFields: true,
          background: isSupportedPlaylistTrackNumberList()
        })
          .then(() => {
            if (revision !== importRefreshRevision || isSongListRequesting?.value) return
            notifyUserOpenedSongList(songListUUID, {
              forceAnalysisPrompt: true,
              source: 'import-finished-current-list'
            })
          })
          .catch(() => {
            // 扫描 IPC 的错误由 useSongsLoader 落盘。
          })
      }
      importRefreshTimer = setTimeout(refreshAfterImport, 1000)
    }
  }

  const onReloadCurrentSongList = (payload?: { uuid?: string; scanData?: ISongInfo[] }) => {
    const listUUID = String(payload?.uuid || '').trim()
    if (!listUUID || listUUID !== songsAreaState.songListUUID) return
    const scanData = Array.isArray(payload?.scanData) ? payload.scanData : []
    if (!scanData.length) {
      void openSongList().catch(() => {})
      return
    }
    originalSongInfoArr.value = markRaw(scanData)
    applyFiltersAndSorting()
    markGlobalSongSearchDirty('scanSongList', { songListUUID: listUUID })
  }

  const loadCurrentSongList = async (
    songListUUID: string,
    options?: {
      resetSelection?: boolean
      notifyUserOpened?: boolean
      forceAnalysisPrompt?: boolean
      source?: string
    }
  ) => {
    if (options?.resetSelection) {
      songsAreaState.selectedSongFilePath.length = 0
    }
    if (!songListUUID) {
      invalidatePendingSongListLoads()
      songsAreaState.songInfoArr = []
      songsAreaState.missingWaveformFilePaths = []
      songsAreaState.totalSongCount = 0
      originalSongInfoArr.value = []
      return
    }
    await openSongList({ waitForFreshAnalysisFields: options?.notifyUserOpened === true })
    if (options?.notifyUserOpened) {
      notifyUserOpenedSongList(songListUUID, {
        ...options,
        source: options.source || 'song-list-load'
      })
    }
  }

  const onNoAudioFileWasScanned = () => {
    runtime.openSongListAfterImportUUID = ''
  }

  // 仅当加载完成后用户仍停留在同一歌单时，才通知“用户主动打开了此歌单”
  const notifyUserOpenedSongList = (songListUUID: string, options?: UserOpenedSongListOptions) => {
    if (!onUserOpenedSongList) return
    if (songsAreaState.songListUUID !== songListUUID) return
    void Promise.resolve(onUserOpenedSongList(songListUUID, options)).catch(() => {})
  }

  // 记录当前 pane 已“打开过”的歌单（无论是否弹框）。
  // 用于区分“真正切换到新歌单”与“程序化 '' → 原值 伪切换 / 组件重挂载”，避免后者重复弹框。
  let lastOpenedUUID = ''

  const onRecordingLibraryChanged = () => {
    if (songsAreaState.songListUUID !== RECORDING_LIBRARY_UUID) return
    void openSongList().catch(() => {})
  }

  onMounted(() => {
    // 歌单成员变更只接受明确的删除/移动事件；播放队列可能是筛选子集或旧快照，
    // 不能根据队列中缺少的路径反向删除 originalSongInfoArr 中的歌曲。
    emitter.on('songsArea/optimistic-remove', onSongsOptimisticallyRemoved)
    emitter.on('songsArea/optimistic-restore', onSongsOptimisticallyRestored)
    emitter.on('songsArea/set-removal-rollback', onSetRemovalRollback)
    emitter.on('songsArea/sync-fields', onSongsFieldsPatched)
    emitter.on('songsRemoved', onSongsRemoved)
    emitter.on('songsMovedByDrag', onSongsMovedByDrag)
    emitter.on('external-playlist/refresh', onExternalPlaylistRefresh)
    window.electron.ipcRenderer.on('song-key-updated', onSongKeyUpdated)
    window.electron.ipcRenderer.on('song-energy-updated', onSongEnergyUpdated)
    window.electron.ipcRenderer.on('song-structure-updated', onSongStructureUpdated)
    window.electron.ipcRenderer.on('song-grid-batch-updated', onSongGridBatchUpdated)
    window.electron.ipcRenderer.on('song-grid-updated', onSongGridUpdated)
    window.electron.ipcRenderer.on('song-hot-cues-updated', onSongHotCuesUpdated)
    window.electron.ipcRenderer.on('song-memory-cues-updated', onSongMemoryCuesUpdated)
    unsubscribeTrackAttributes = subscribeTrackAttributesUpdated(applyTrackAttributeUpdates)
    window.electron.ipcRenderer.on('importFinished', onImportFinished)
    window.electron.ipcRenderer.on('noAudioFileWasScanned', onNoAudioFileWasScanned)
    window.electron.ipcRenderer.on(RECORDING_LIBRARY_CHANGED_EVENT, onRecordingLibraryChanged)
    emitter.on(RECORDING_LIBRARY_CHANGED_EVENT, onRecordingLibraryChanged)
    emitter.on('songsArea/reload-if-current', onReloadCurrentSongList)
    // 组件挂载（含切分屏/进出 Pioneer 等导致的重挂载）恢复已有歌单时不弹框，
    // 仅记录已打开的歌单，待用户真正切换歌单时才询问。
    lastOpenedUUID = songsAreaState.songListUUID || ''
    void loadCurrentSongList(songsAreaState.songListUUID).catch(() => {})
  })

  onUnmounted(() => {
    cancelImportRefresh()
    emitter.off('songsArea/optimistic-remove', onSongsOptimisticallyRemoved)
    emitter.off('songsArea/optimistic-restore', onSongsOptimisticallyRestored)
    emitter.off('songsArea/set-removal-rollback', onSetRemovalRollback)
    emitter.off('songsArea/sync-fields', onSongsFieldsPatched)
    emitter.off('songsRemoved', onSongsRemoved)
    emitter.off('songsMovedByDrag', onSongsMovedByDrag)
    emitter.off('external-playlist/refresh', onExternalPlaylistRefresh)
    window.electron.ipcRenderer.removeListener('song-key-updated', onSongKeyUpdated)
    window.electron.ipcRenderer.removeListener('song-energy-updated', onSongEnergyUpdated)
    window.electron.ipcRenderer.removeListener('song-structure-updated', onSongStructureUpdated)
    window.electron.ipcRenderer.removeListener('song-grid-batch-updated', onSongGridBatchUpdated)
    window.electron.ipcRenderer.removeListener('song-grid-updated', onSongGridUpdated)
    window.electron.ipcRenderer.removeListener('song-hot-cues-updated', onSongHotCuesUpdated)
    window.electron.ipcRenderer.removeListener('song-memory-cues-updated', onSongMemoryCuesUpdated)
    unsubscribeTrackAttributes?.()
    unsubscribeTrackAttributes = null
    window.electron.ipcRenderer.removeListener('importFinished', onImportFinished)
    window.electron.ipcRenderer.removeListener('noAudioFileWasScanned', onNoAudioFileWasScanned)
    window.electron.ipcRenderer.removeListener(
      RECORDING_LIBRARY_CHANGED_EVENT,
      onRecordingLibraryChanged
    )
    emitter.off(RECORDING_LIBRARY_CHANGED_EVENT, onRecordingLibraryChanged)
    emitter.off('songsArea/reload-if-current', onReloadCurrentSongList)
  })

  // 切换歌单时刷新列表
  watch(
    () => songsAreaState.songListUUID,
    async (newUUID) => {
      songsAreaState.searchQuery = ''
      // 仅在真正切换到“此前未打开过的非空歌单”时才询问分析；
      // 程序化的 '' → 原值 伪切换（如把歌曲移动到当前歌单后强制刷新）目标仍是已打开歌单，不弹框。
      const notifyUserOpened = !!newUUID && newUUID !== lastOpenedUUID
      if (newUUID) lastOpenedUUID = newUUID
      await loadCurrentSongList(newUUID, {
        resetSelection: true,
        notifyUserOpened,
        source: 'song-list-watch'
      })
    }
  )
}
