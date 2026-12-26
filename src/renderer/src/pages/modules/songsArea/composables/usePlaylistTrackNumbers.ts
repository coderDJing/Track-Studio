import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { computed, markRaw, onScopeDispose, ref, type Ref, type ShallowRef } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import libraryUtils from '@renderer/utils/libraryUtils'
import { t } from '@renderer/utils/translate'
import { expandBlockMemberIds, snapBlockInsertIndex } from '@shared/setOrderBlocks'
import type { ISongInfo, ISongsAreaColumn } from '../../../../../../types/globals'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'

type UsePlaylistTrackNumbersParams = {
  runtime: ReturnType<typeof useRuntimeStore>
  songsAreaState: ISongsAreaPaneRuntimeState
  originalSongInfoArr: ShallowRef<ISongInfo[]>
  columnData: Ref<ISongsAreaColumn[]>
  importSubset?: Ref<ReadonlySet<string> | null>
  compatibleKeyFilterActive: Ref<boolean>
  isRequesting: Ref<boolean>
  lastAppliedSongListUUID: Ref<string>
  applyFiltersAndSorting: () => void
  resolveCoreLibraryNameBySongListUUID: (uuid: string) => string
}

const normalizePath = (value: string | undefined | null) => rendererFilePathKey(String(value || ''))

const normalizeSetItemId = (value: string | undefined | null) => String(value || '').trim()

const buildNumberMap = (orderedIds: string[], normalizeId: (value: string) => string) =>
  new Map(orderedIds.map((id, index) => [normalizeId(id), index + 1]))

export const usePlaylistTrackNumbers = (params: UsePlaylistTrackNumbersParams) => {
  const {
    runtime,
    songsAreaState,
    originalSongInfoArr,
    columnData,
    isRequesting,
    applyFiltersAndSorting,
    resolveCoreLibraryNameBySongListUUID
  } = params

  const trackNumberMutationPending = ref(false)
  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  const isSupportedPlaylistTrackNumberList = computed(() => {
    const libraryName = resolveCoreLibraryNameBySongListUUID(songsAreaState.songListUUID)
    const nodeType = libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type
    return (
      nodeType === 'setList' ||
      (nodeType === 'songList' &&
        (libraryName === 'FilterLibrary' || libraryName === 'CuratedLibrary'))
    )
  })

  const isSetPlaylistTrackNumberList = computed(
    () => libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type === 'setList'
  )

  const hasActiveTrackFilters = computed(
    () =>
      !!params.importSubset?.value ||
      !!songsAreaState.searchQuery.trim() ||
      params.compatibleKeyFilterActive.value ||
      columnData.value.some((column) => Boolean(column.filterActive))
  )

  const sortedTrackColumn = computed(
    () => columnData.value.find((column) => Boolean(column.order)) || null
  )

  const canChangeTrackNumbers = computed(
    () =>
      isSupportedPlaylistTrackNumberList.value &&
      params.lastAppliedSongListUUID.value === songsAreaState.songListUUID &&
      !isRequesting.value &&
      !trackNumberMutationPending.value &&
      songsAreaState.songInfoArr.length > 1 &&
      songsAreaState.songInfoArr.length === originalSongInfoArr.value.length &&
      !hasActiveTrackFilters.value
  )

  const canReorderPlaylistTracks = computed(
    () => canChangeTrackNumbers.value && sortedTrackColumn.value?.key === 'index'
  )

  const canRenumberPlaylistTracks = computed(
    () =>
      canChangeTrackNumbers.value &&
      Boolean(sortedTrackColumn.value) &&
      sortedTrackColumn.value?.key !== 'index'
  )

  const syncPlayingSongListSnapshot = () => {
    if (runtime.playingData.playingSongListUUID !== songsAreaState.songListUUID) return
    runtime.playingData.playingSongListData = [...songsAreaState.songInfoArr]
    const currentPlayingSong = runtime.playingData.playingSong
    if (!currentPlayingSong?.filePath) return
    const currentSetItemId = normalizeSetItemId(currentPlayingSong.setItemId)
    const matchedSong = songsAreaState.songInfoArr.find((song) => {
      if (isSetPlaylistTrackNumberList.value && currentSetItemId) {
        return normalizeSetItemId(song.setItemId) === currentSetItemId
      }
      return normalizePath(song.filePath) === normalizePath(currentPlayingSong.filePath)
    })
    if (!matchedSong) return
    runtime.playingData.playingSong = {
      ...currentPlayingSong,
      playlistTrackNumber: matchedSong.playlistTrackNumber
    }
  }

  const normalizeTrackNumberId = (value: string) =>
    isSetPlaylistTrackNumberList.value ? normalizeSetItemId(value) : normalizePath(value)

  const getTrackNumberId = (song: ISongInfo) =>
    isSetPlaylistTrackNumberList.value
      ? normalizeSetItemId(song.setItemId)
      : String(song.filePath || '').trim()

  const getOrderedTrackNumberIds = (songs: ISongInfo[]) =>
    songs.map(getTrackNumberId).filter(Boolean)

  const applyTrackNumbers = (numberMap: ReadonlyMap<string, number>) => {
    const songs = originalSongInfoArr.value
    if (songs.length !== numberMap.size) return
    const nextSongs = new Array<ISongInfo>(songs.length)
    for (const song of songs) {
      const number = numberMap.get(normalizeTrackNumberId(getTrackNumberId(song)))
      if (number === undefined || nextSongs[number - 1]) return
      nextSongs[number - 1] =
        song.playlistTrackNumber === number ? song : { ...song, playlistTrackNumber: number }
    }
    if (nextSongs.every((song, index) => song === songs[index])) return
    originalSongInfoArr.value = markRaw(nextSongs)
    applyFiltersAndSorting()
    syncPlayingSongListSnapshot()
  }

  const showTrackNumberError = async (error: unknown) => {
    const message =
      error instanceof Error && error.message.trim() ? error.message : t('common.unknownError')
    await confirm({
      title: t('common.error'),
      content: [message],
      confirmShow: false
    })
  }

  const persistTrackNumbers = async (orderedIds: string[]) => {
    const uuid = songsAreaState.songListUUID
    const libraryUuid = runtime.libraryTree.uuid
    const isSet = isSetPlaylistTrackNumberList.value
    const numberMap = buildNumberMap(orderedIds, normalizeTrackNumberId)
    const songs = originalSongInfoArr.value
    if (numberMap.size !== songs.length || orderedIds.length !== songs.length) return
    const currentIds = getOrderedTrackNumberIds(songs).map(normalizeTrackNumberId)
    const uniqueCurrentIds = new Set(currentIds)
    if (uniqueCurrentIds.size !== numberMap.size || currentIds.some((id) => !numberMap.has(id))) {
      return
    }
    const isCurrentPane = () =>
      !disposed &&
      libraryUuid === runtime.libraryTree.uuid &&
      uuid === songsAreaState.songListUUID &&
      uuid === params.lastAppliedSongListUUID.value
    const songListPath = isSet ? '' : libraryUtils.findDirPathByUuid(uuid)
    if (!isSet && !songListPath) {
      await showTrackNumberError(new Error(t('tracks.playlistTrackNumbersMissingPath')))
      return
    }
    const isNoop = songs.every(
      (song) =>
        song.playlistTrackNumber === numberMap.get(normalizeTrackNumberId(getTrackNumberId(song)))
    )
    if (isNoop) {
      try {
        emitter.emit('songsArea/clipboardHint', {
          message: t('tracks.playlistTrackNumbersAlreadyMatchHint')
        })
      } catch {}
      return
    }
    trackNumberMutationPending.value = true
    try {
      const result = isSet
        ? await window.electron.ipcRenderer.invoke('setList:reorder', {
            playlistUuid: uuid,
            orderedIds
          })
        : await window.electron.ipcRenderer.invoke('songList:reorder-track-numbers', {
            songListPath,
            orderedFilePaths: orderedIds
          })
      if (isSet ? result !== true : !result?.updated || Number(result?.total || 0) <= 0) {
        throw new Error(t('tracks.playlistTrackNumbersWriteFailed'))
      }
      if (isCurrentPane()) applyTrackNumbers(numberMap)
      try {
        emitter.emit('playlistContentChanged', { uuids: [uuid] })
        if (isSet) emitter.emit('setList/itemsChanged', { uuids: [uuid] })
        if (isCurrentPane()) {
          emitter.emit('songsArea/clipboardHint', {
            message: t('tracks.playlistTrackNumbersRenumberedHint', {
              count: orderedIds.length
            })
          })
        }
      } catch {}
    } catch (error) {
      await showTrackNumberError(error)
    } finally {
      trackNumberMutationPending.value = false
    }
  }

  const buildReorderedVisibleSongs = (sourceItemIds: string[], targetIndex: number) => {
    const normalizedSourceSet = new Set(
      sourceItemIds.map((itemId) => normalizeTrackNumberId(itemId)).filter(Boolean)
    )
    const currentVisibleSongs = [...songsAreaState.songInfoArr]
    const moving = currentVisibleSongs.filter((song) =>
      normalizedSourceSet.has(normalizeTrackNumberId(getTrackNumberId(song)))
    )
    if (moving.length === 0) return null
    const remaining = currentVisibleSongs.filter(
      (song) => !normalizedSourceSet.has(normalizeTrackNumberId(getTrackNumberId(song)))
    )
    let insertIndex = remaining.length
    if (targetIndex <= 0) {
      insertIndex = 0
    } else if (targetIndex < currentVisibleSongs.length) {
      const movingBefore = currentVisibleSongs
        .slice(0, Math.min(targetIndex, currentVisibleSongs.length))
        .filter((song) =>
          normalizedSourceSet.has(normalizeTrackNumberId(getTrackNumberId(song)))
        ).length
      insertIndex = Math.max(0, Math.min(remaining.length, targetIndex - movingBefore))
    }
    return [...remaining.slice(0, insertIndex), ...moving, ...remaining.slice(insertIndex)]
  }

  const handlePlaylistReorder = async (payload: {
    sourceItemIds: string[]
    targetIndex: number
  }) => {
    if (!canReorderPlaylistTracks.value) return
    const blockRows = songsAreaState.songInfoArr.map((song) => ({
      id: getTrackNumberId(song),
      blockId: isSetPlaylistTrackNumberList.value ? song.orderBlockId : undefined
    }))
    const sourceItemIds = expandBlockMemberIds(blockRows, payload.sourceItemIds)
    const targetIndex = snapBlockInsertIndex(blockRows, sourceItemIds, payload.targetIndex)
    const reorderedVisibleSongs = buildReorderedVisibleSongs(sourceItemIds, targetIndex)
    if (!reorderedVisibleSongs) return
    const isDescending = sortedTrackColumn.value?.order === 'desc'
    const orderedIds = getOrderedTrackNumberIds(
      isDescending ? [...reorderedVisibleSongs].reverse() : reorderedVisibleSongs
    )
    await persistTrackNumbers(orderedIds)
  }

  const handleRenumberTracksByVisibleOrder = async () => {
    if (!canRenumberPlaylistTracks.value) return
    await persistTrackNumbers(getOrderedTrackNumberIds(songsAreaState.songInfoArr))
  }

  return {
    trackNumberMutationPending,
    hasActiveTrackFilters,
    canReorderPlaylistTracks,
    canRenumberPlaylistTracks,
    handlePlaylistReorder,
    handleRenumberTracksByVisibleOrder
  }
}
