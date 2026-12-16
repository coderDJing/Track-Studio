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
  let cleanupTimer: ReturnType<typeof setTimeout> | null = null
  let activeDragPaths: string[] | null = null
  let globalListenersAttached = false

  const detachGlobalCleanup = () => {
    if (
      !globalListenersAttached ||
      typeof window === 'undefined' ||
      typeof window.removeEventListener !== 'function'
    )
      return
    globalListenersAttached = false
    window.removeEventListener('dragend', handleSongDragEnd, true)
    window.removeEventListener('drop', handleSongDragEnd)
    window.removeEventListener('blur', handleSongDragEnd)
  }

  const attachGlobalCleanup = () => {
    if (
      globalListenersAttached ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    )
      return
    globalListenersAttached = true
    window.addEventListener('dragend', handleSongDragEnd, true)
    window.addEventListener('drop', handleSongDragEnd)
    window.addEventListener('blur', handleSongDragEnd)
  }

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

    if (cleanupTimer !== null) {
      clearTimeout(cleanupTimer)
      cleanupTimer = null
    }

    runtime.externalLibraryDrag = {
      playlist: [...params.visibleSongs.value],
      selected: selectedTracks,
      primarySong: { ...song }
    }
    runtime.songDragActive = true
    runtime.songDragMode = 'internal'
    runtime.draggingSongFilePaths = filePaths
    activeDragPaths = runtime.draggingSongFilePaths
    runtime.draggingPrimarySong = { ...song }
    runtime.dragSourceSongListUUID = params.currentPlaybackListKey.value
    runtime.dragSourceMixtapeItemIds = selectedTracks
      .map((item) => String(item.mixtapeItemId || '').trim())
      .filter(Boolean)
    runtime.songDragCartOnly = Boolean(params.cartOnly?.value)
    runtime.songDragOriginDeck = ''

    attachGlobalCleanup()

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
    detachGlobalCleanup()
    const paths = activeDragPaths ?? runtime.draggingSongFilePaths
    activeDragPaths = null
    if (!paths.length) return
    runtime.songDragSuppressClickUntilMs = Date.now() + 450
    if (cleanupTimer !== null) {
      clearTimeout(cleanupTimer)
      cleanupTimer = null
    }
    cleanupTimer = setTimeout(() => {
      cleanupTimer = null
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
