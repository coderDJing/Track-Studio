import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { reactive, ref } from 'vue'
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

  const resetRegionDragState = () => {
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
      const result = reportSongCartTarget(event, { kind: 'deck', deck })
      regionDragDepth[regionId] += 1
      hoveredDeckKey.value = result.accepted ? deck : null
      return
    }
    if (!isSongDrag(event) || isSameDeckOrigin(deck)) return
    regionDragDepth[regionId] += 1
    hoveredDeckKey.value = deck
  }

  const handleRegionDragOver = (regionId: number, event: DragEvent) => {
    const deck = resolveDeckByRegion(regionId)
    if (isSongCartDrag()) {
      const result = reportSongCartTarget(event, { kind: 'deck', deck })
      hoveredDeckKey.value = result.accepted ? deck : null
      return
    }
    if (!isSongDrag(event) || isSameDeckOrigin(deck)) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
      return
    }
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    hoveredDeckKey.value = deck
  }

  const handleRegionDragLeave = (regionId: number, event: DragEvent) => {
    if (!isSongDrag(event)) return
    regionDragDepth[regionId] = Math.max(0, regionDragDepth[regionId] - 1)
    const deck = resolveDeckByRegion(regionId)
    requestAnimationFrame(() => {
      if (resolveDeckDragDepth(deck) === 0 && hoveredDeckKey.value === deck) {
        hoveredDeckKey.value = null
      }
    })
  }

  const handleRegionDrop = (regionId: number, event: DragEvent) => {
    const deck = resolveDeckByRegion(regionId)
    if (isSongCartDrag()) {
      resetRegionDragState()
      void performSongCartDrop({ kind: 'deck', deck })
      return
    }
    if (!isSongDrag(event) || isSameDeckOrigin(deck)) return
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

  return {
    isDeckHovered,
    handleRegionDragEnter,
    handleRegionDragOver,
    handleRegionDragLeave,
    handleRegionDrop,
    handleGlobalDragFinish
  }
}
