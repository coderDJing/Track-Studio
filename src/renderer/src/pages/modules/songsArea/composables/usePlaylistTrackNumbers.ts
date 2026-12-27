import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { computed, markRaw, onScopeDispose, ref, type Ref, type ShallowRef } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import libraryUtils from '@renderer/utils/libraryUtils'
import { t } from '@renderer/utils/translate'
import { expandBlockMemberIds, snapBlockInsertIndex } from '@shared/setOrderBlocks'
import { projectTrackOrder } from './playlistTrackOrder'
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
    if (!matchedSong || currentPlayingSong.playlistTrackNumber === matchedSong.playlistTrackNumber)
      return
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

  const showTrackNumberError = async (error: unknown) => {
    const message =
      error instanceof Error && error.message.trim() ? error.message : t('common.unknownError')
    await confirm({
      title: t('common.error'),
      content: [message],
      confirmShow: false
    })
  }

  const persistTrackNumbers = async (orderedIds: string[], expectedIds?: string[]) => {
    const uuid = songsAreaState.songListUUID
    const libraryUuid = runtime.libraryTree.uuid
    const isSet = isSetPlaylistTrackNumberList.value
    const numberMap = buildNumberMap(orderedIds, normalizeTrackNumberId)
    const songs = originalSongInfoArr.value
    if (numberMap.size !== songs.length || orderedIds.length !== songs.length) return
    const getId = (song: ISongInfo) => normalizeTrackNumberId(getTrackNumberId(song))
    const planned = projectTrackOrder(songs, numberMap, getId)
    if (!planned) return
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
    if (planned === songs) {
      try {
        emitter.emit('songsArea/clipboardHint', {
          message: t('tracks.playlistTrackNumbersAlreadyMatchHint')
        })
      } catch {}
      return
    }
    // SET 拖动只预览可见顺序，原始列表和播放队列等数据库确认后再提交。
    const previousVisible = songsAreaState.songInfoArr
    const preview =
      isSet && expectedIds
        ? markRaw(sortedTrackColumn.value?.order === 'desc' ? [...planned].reverse() : planned)
        : null
    trackNumberMutationPending.value = true
    if (preview) songsAreaState.songInfoArr = preview
    try {
      const result = isSet
        ? await window.electron.ipcRenderer.invoke('setList:reorder', {
            playlistUuid: uuid,
            orderedIds,
            ...(expectedIds ? { expectedIds } : {})
          })
        : await window.electron.ipcRenderer.invoke('songList:reorder-track-numbers', {
            songListPath,
            orderedFilePaths: orderedIds
          })
      if (isSet ? result !== true : !result?.updated || Number(result?.total || 0) <= 0) {
        throw new Error(t('tracks.playlistTrackNumbersWriteFailed'))
      }
      if (isCurrentPane()) {
        const current = originalSongInfoArr.value
        const next = current === songs ? planned : projectTrackOrder(current, numberMap, getId)
        if (next && next !== current) {
          originalSongInfoArr.value = markRaw(next)
          if (next !== planned || songsAreaState.songInfoArr !== preview) applyFiltersAndSorting()
          syncPlayingSongListSnapshot()
        }
      }
      try {
        if (preview) {
          // 排序不改变曲目数。其他窗格只需序号，无需重新读取音频、标签和 Cue。
          emitter.emit('setList/itemsChanged', { uuids: [uuid], order: numberMap })
        } else {
          emitter.emit('playlistContentChanged', { uuids: [uuid] })
          if (isSet) emitter.emit('setList/itemsChanged', { uuids: [uuid] })
        }
        if (isCurrentPane()) {
          emitter.emit('songsArea/clipboardHint', {
            message: t('tracks.playlistTrackNumbersRenumberedHint', {
              count: orderedIds.length
            })
          })
        }
      } catch {}
    } catch (error) {
      if (preview && isCurrentPane()) {
        if (songsAreaState.songInfoArr === preview) {
          if (originalSongInfoArr.value === songs) songsAreaState.songInfoArr = previousVisible
          else applyFiltersAndSorting()
        }
        emitter.emit('setList/itemsChanged', { uuids: [uuid] })
      }
      await showTrackNumberError(error)
    } finally {
      trackNumberMutationPending.value = false
    }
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
    const selected = new Set(sourceItemIds.map(normalizeTrackNumberId).filter(Boolean))
    const before: string[] = []
    const moving: string[] = []
    const after: string[] = []
    blockRows.forEach(({ id }, index) => {
      if (selected.has(normalizeTrackNumberId(id))) moving.push(id)
      else if (index < targetIndex) before.push(id)
      else after.push(id)
    })
    if (!moving.length) return
    const orderedIds = before.concat(moving, after)
    const expectedIds = isSetPlaylistTrackNumberList.value
      ? blockRows.map(({ id }) => id)
      : undefined
    const isDescending = sortedTrackColumn.value?.order === 'desc'
    if (isDescending) {
      orderedIds.reverse()
      expectedIds?.reverse()
    }
    await persistTrackNumbers(orderedIds, expectedIds)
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
