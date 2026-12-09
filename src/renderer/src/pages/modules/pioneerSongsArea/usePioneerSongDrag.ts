import type { ComputedRef, Ref } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from '../../../../../types/globals'

type UsePioneerSongDragParams = {
  selectedRowKeys: Ref<string[]>
  visibleSongs: Ref<ISongInfo[]>
  currentPlaybackListKey: ComputedRef<string>
  resolveSelectedTracks: (fallback?: ISongInfo) => ISongInfo[]
  allowDrag?: ComputedRef<boolean>
  cartOnly?: ComputedRef<boolean>
}

export const usePioneerSongDrag = (params: UsePioneerSongDragParams) => {
  const runtime = useRuntimeStore()

  const handleSongDragStart = (event: DragEvent, song: ISongInfo) => {
    if (params.allowDrag && !params.allowDrag.value) return
    const rowKey = song.mixtapeItemId || song.filePath
    if (!rowKey || !params.currentPlaybackListKey.value) return
    if (!params.selectedRowKeys.value.includes(rowKey)) {
      params.selectedRowKeys.value = [rowKey]
    }
    const selectedTracks = params.resolveSelectedTracks(song).filter((item) => item.filePath)
    const filePaths = selectedTracks.map((item) => item.filePath)
    if (!filePaths.length) return

    runtime.externalLibraryDrag = {
      playlist: [...params.visibleSongs.value],
      selected: selectedTracks,
      primarySong: { ...song }
    }
    runtime.songDragActive = true
    runtime.songDragMode = 'internal'
    runtime.draggingSongFilePaths = filePaths
    runtime.draggingPrimarySong = { ...song }
    runtime.dragSourceSongListUUID = params.currentPlaybackListKey.value
    runtime.dragSourceMixtapeItemIds = selectedTracks
      .map((item) => String(item.mixtapeItemId || '').trim())
      .filter(Boolean)
    runtime.songDragCartOnly = Boolean(params.cartOnly?.value)
    runtime.songDragOriginDeck = ''

    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'copyMove'
      event.dataTransfer.setData(
        'application/x-song-drag',
        JSON.stringify({
          type: 'song',
          sourceLibraryName: 'PioneerDeviceLibrary',
          sourceSongListUUID: params.currentPlaybackListKey.value
        })
      )
    }
  }

  const handleSongDragEnd = () => {
    runtime.songDragSuppressClickUntilMs = Date.now() + 450
    const paths = runtime.draggingSongFilePaths
    window.setTimeout(() => {
      if (runtime.draggingSongFilePaths !== paths) return
      runtime.externalLibraryDrag = null
      runtime.songDragActive = false
      runtime.songDragMode = ''
      runtime.draggingSongFilePaths = []
      runtime.draggingPrimarySong = null
      runtime.dragSourceSongListUUID = ''
      runtime.dragSourceMixtapeItemIds = []
      runtime.songDragCartOnly = false
      runtime.songDragOriginDeck = ''
    }, 800)
  }

  return {
    handleSongDragStart,
    handleSongDragEnd
  }
}
