import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { onScopeDispose, reactive, ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { buildHorizontalBrowseSongSnapshot } from '@renderer/composables/horizontalBrowse/horizontalBrowseShellSongs'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type { HorizontalBrowseDeckSongSourceOptions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSourceState'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { qqDeckDrag, qqDragMime } from '@renderer/utils/qqMusic'
import {
  isSongCartDrag,
  performSongCartDrop,
  reportSongCartTarget
} from '@renderer/utils/songCart/songCartDragOut'

type DeckKey = HorizontalBrowseDeckKey

type UseHorizontalBrowseDeckDropParams = {
  resolveSongsAreaStateBySongListUUID: (songListUUID: string) => { songInfoArr: ISongInfo[] } | null
  resolveSongListSnapshot: (songListUUID: string) => ISongInfo[]
  assignSongToDeck: (
    deck: DeckKey,
    song: ISongInfo,
    sourceOptions?: HorizontalBrowseDeckSongSourceOptions
  ) => Promise<unknown>
}

const resolveDeckByRegion = (regionId: number): DeckKey => (regionId <= 4 ? 'top' : 'bottom')

export const useHorizontalBrowseDeckDrop = (params: UseHorizontalBrowseDeckDropParams) => {
  const runtime = useRuntimeStore()
  const hoveredDeckKey = ref<DeckKey | null>(null)
  const regionDragDepth = reactive<Record<number, number>>({
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0
  })

  let dragLeaveRafId = 0

  const cancelPendingDragLeave = () => {
    if (dragLeaveRafId) {
      cancelAnimationFrame(dragLeaveRafId)
      dragLeaveRafId = 0
    }
  }

  const resetRegionDragState = () => {
    cancelPendingDragLeave()
    hoveredDeckKey.value = null
    for (const key of Object.keys(regionDragDepth)) {
      regionDragDepth[Number(key)] = 0
    }
  }

  const isQqDrag = (event: DragEvent) => event.dataTransfer?.types.includes(qqDragMime)
  const isSongDrag = (event: DragEvent) =>
    isSongCartDrag() ||
    isQqDrag(event) ||
    event.dataTransfer?.types.includes('application/x-song-drag')
  const isSameDeckOrigin = (deck: DeckKey) =>
    !isSongCartDrag() && runtime.songDragOriginDeck === deck

  const findMatchingLiveSong = (
    songs: readonly ISongInfo[] | undefined,
    filePath: string,
    primarySong: ISongInfo | null
  ) => {
    if (!songs?.length) return undefined
    const primarySetItemId = String(primarySong?.setItemId || '').trim()
    if (primarySetItemId) {
      return songs.find((song) => String(song.setItemId || '').trim() === primarySetItemId)
    }
    const primaryMixtapeItemId = String(primarySong?.mixtapeItemId || '').trim()
    if (primaryMixtapeItemId) {
      return songs.find((song) => String(song.mixtapeItemId || '').trim() === primaryMixtapeItemId)
    }
    return songs.find((song) => sameRendererFilePath(song.filePath, filePath))
  }

  const resolveDraggedSong = () => {
    const externalSong =
      runtime.externalLibraryDrag?.primarySong ?? runtime.externalLibraryDrag?.selected[0]
    if (externalSong) return { ...externalSong }
    const primarySong = runtime.draggingPrimarySong
    const filePath = String(
      primarySong?.filePath || runtime.draggingSongFilePaths?.[0] || ''
    ).trim()
    if (!filePath) return null

    const sourceSongListUUID = String(runtime.dragSourceSongListUUID || '').trim()
    const sourceSongsAreaState = params.resolveSongsAreaStateBySongListUUID(sourceSongListUUID)
    const currentSong =
      findMatchingLiveSong(sourceSongsAreaState?.songInfoArr, filePath, primarySong) ||
      findMatchingLiveSong(runtime.songsArea.songInfoArr, filePath, primarySong) ||
      findMatchingLiveSong(runtime.playingData.playingSongListData, filePath, primarySong)

    if (currentSong) return { ...currentSong }
    if (primarySong && sameRendererFilePath(primarySong.filePath, filePath)) {
      return { ...primarySong }
    }
    return buildHorizontalBrowseSongSnapshot(filePath)
  }

  const resolveDeckDragDepth = (deck: DeckKey) => {
    if (deck === 'top') {
      return regionDragDepth[1] + regionDragDepth[2] + regionDragDepth[3] + regionDragDepth[4]
    }
    return regionDragDepth[5] + regionDragDepth[6] + regionDragDepth[7] + regionDragDepth[8]
  }

  const handleRegionDragEnter = (regionId: number, event: DragEvent) => {
    const deck = resolveDeckByRegion(regionId)
    if (isSongCartDrag()) {
      event.stopPropagation?.()
      cancelPendingDragLeave()
      const result = reportSongCartTarget(event, { kind: 'deck', deck })
      regionDragDepth[regionId] += 1
      hoveredDeckKey.value = result.accepted ? deck : null
      return
    }
    if (!isSongDrag(event) || isSameDeckOrigin(deck)) return
    event.preventDefault?.()
    event.stopPropagation?.()
    cancelPendingDragLeave()
    regionDragDepth[regionId] += 1
    hoveredDeckKey.value = deck
  }

  const handleRegionDragOver = (regionId: number, event: DragEvent) => {
    const deck = resolveDeckByRegion(regionId)
    if (isSongCartDrag()) {
      event.stopPropagation?.()
      const result = reportSongCartTarget(event, { kind: 'deck', deck })
      hoveredDeckKey.value = result.accepted ? deck : null
      return
    }
    if (!isSongDrag(event) || isSameDeckOrigin(deck)) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
      return
    }
    event.preventDefault?.()
    event.stopPropagation?.()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    hoveredDeckKey.value = deck
  }

  const handleRegionDragLeave = (regionId: number, event: DragEvent) => {
    const deck = resolveDeckByRegion(regionId)
    if (!isSongDrag(event) && regionDragDepth[regionId] === 0 && hoveredDeckKey.value !== deck) {
      return
    }
    event.stopPropagation?.()
    regionDragDepth[regionId] = Math.max(0, regionDragDepth[regionId] - 1)
    cancelPendingDragLeave()
    dragLeaveRafId = requestAnimationFrame(() => {
      dragLeaveRafId = 0
      if (resolveDeckDragDepth(deck) === 0 && hoveredDeckKey.value === deck) {
        hoveredDeckKey.value = null
      }
    })
  }

  const handleRegionDrop = (regionId: number, event: DragEvent) => {
    const deck = resolveDeckByRegion(regionId)
    if (isSongCartDrag()) {
      event.preventDefault?.()
      event.stopPropagation?.()
      resetRegionDragState()
      void performSongCartDrop({ kind: 'deck', deck })
      return
    }
    if (!isSongDrag(event) || isSameDeckOrigin(deck)) return
    event.preventDefault?.()
    event.stopPropagation?.()
    if (isQqDrag(event)) {
      const source = qqDeckDrag.value
      resetRegionDragState()
      if (source) void params.assignSongToDeck(deck, source.song, source)
      return
    }
    const song = resolveDraggedSong()
    const sourceSongListUUID = String(runtime.dragSourceSongListUUID || '').trim()
    const sourceSongListData =
      runtime.externalLibraryDrag?.playlist ?? params.resolveSongListSnapshot(sourceSongListUUID)
    resetRegionDragState()
    if (!song) return
    void params.assignSongToDeck(deck, song, {
      sourceSongListUUID,
      sourceSongListData
    })
  }

  const isDeckHovered = (deck: DeckKey) => hoveredDeckKey.value === deck
  const handleGlobalDragFinish = () => resetRegionDragState()

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('blur', handleGlobalDragFinish)
    onScopeDispose(() => {
      window.removeEventListener('blur', handleGlobalDragFinish)
      resetRegionDragState()
    }, true)
  } else {
    onScopeDispose(() => {
      resetRegionDragState()
    }, true)
  }

  return {
    isDeckHovered,
    handleRegionDragEnter,
    handleRegionDragOver,
    handleRegionDragLeave,
    handleRegionDrop,
    handleGlobalDragFinish
  }
}
