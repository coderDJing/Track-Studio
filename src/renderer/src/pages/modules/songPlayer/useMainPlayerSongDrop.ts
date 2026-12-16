import { onMounted, onUnmounted, ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { isNeteasePendingPath, isNeteasePreviewUrl } from '@shared/netease'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'
import { qqDeckDrag, qqDragMime } from '@renderer/utils/qqMusic'
import { selectBrowserSong } from '@renderer/utils/songListPlaybackSelection'
import { queueMainPlayerPlayingAnalysis } from '@renderer/utils/playlistAnalysisGate'
import {
  isSongCartDrag,
  performSongCartDrop,
  reportSongCartTarget
} from '@renderer/utils/songCart/songCartDragOut'

/** 主播放器接收歌曲拖入：支持从购物车、歌曲列表、DJ 曲库、QQ 音乐或双轨拖入加载单曲。 */
export function useMainPlayerSongDrop() {
  const runtime = useRuntimeStore()
  const dropHover = ref(false)
  let enterDepth = 0

  const isPlainSongDrag = (event: DragEvent) => {
    if (runtime.songDragOriginDeck === 'browser') return false
    if (runtime.songDragMode === 'external' || runtime.dragItemData || runtime.dragTableHeader) {
      return false
    }
    const types = event.dataTransfer?.types
    if (types?.includes(qqDragMime)) return Boolean(qqDeckDrag.value)
    return Boolean(
      types?.includes('application/x-song-drag') ||
      (runtime.songDragActive && runtime.draggingSongFilePaths.length > 0)
    )
  }

  const resolveDraggedSong = (): {
    song: ISongInfo
    listUuid: string
    listData: ISongInfo[]
  } | null => {
    if (qqDeckDrag.value) {
      return {
        song: { ...qqDeckDrag.value.song },
        listUuid: qqDeckDrag.value.sourceSongListUUID,
        listData: [...qqDeckDrag.value.sourceSongListData]
      }
    }
    const externalSong =
      runtime.externalLibraryDrag?.primarySong ?? runtime.externalLibraryDrag?.selected[0]
    if (externalSong) {
      return {
        song: { ...externalSong },
        listUuid: runtime.dragSourceSongListUUID,
        listData: runtime.externalLibraryDrag?.playlist
          ? [...runtime.externalLibraryDrag.playlist]
          : [{ ...externalSong }]
      }
    }
    const primary = runtime.draggingPrimarySong
    const filePath = String(primary?.filePath || runtime.draggingSongFilePaths[0] || '').trim()
    if (!filePath) return null
    const listUuid = String(runtime.dragSourceSongListUUID || '').trim()
    let sourceList: ISongInfo[] = []
    if (listUuid) {
      for (const pane of ['single', 'left', 'right'] as const) {
        const state = runtime.songsAreaPanels.panes[pane]
        if (state.songListUUID === listUuid && state.songInfoArr.length) {
          sourceList = [...state.songInfoArr]
          break
        }
      }
    }
    const matched =
      sourceList.find((item) => sameRendererFilePath(item.filePath, filePath)) || primary
    if (!matched) return null
    return {
      song: { ...matched },
      listUuid,
      listData: sourceList.length ? sourceList : [{ ...matched }]
    }
  }

  const resetHover = () => {
    enterDepth = 0
    dropHover.value = false
  }

  onMounted(() => {
    if (typeof window === 'undefined') return
    window.addEventListener('dragend', resetHover, true)
    window.addEventListener('drop', resetHover, true)
  })

  onUnmounted(() => {
    if (typeof window === 'undefined') return
    window.removeEventListener('dragend', resetHover, true)
    window.removeEventListener('drop', resetHover, true)
  })

  const handleDragEnter = (event: DragEvent) => {
    if (isSongCartDrag()) {
      const evalResult = reportSongCartTarget(event, { kind: 'player' })
      enterDepth += 1
      dropHover.value = evalResult.accepted
      return
    }
    if (!isPlainSongDrag(event)) return
    event.preventDefault()
    enterDepth += 1
    dropHover.value = true
  }

  const handleDragOver = (event: DragEvent) => {
    if (isSongCartDrag()) {
      const evalResult = reportSongCartTarget(event, { kind: 'player' })
      dropHover.value = evalResult.accepted
      return
    }
    if (!isPlainSongDrag(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    dropHover.value = true
  }

  const handleDragLeave = (event: DragEvent) => {
    if (!isSongCartDrag() && !isPlainSongDrag(event)) return
    enterDepth = Math.max(0, enterDepth - 1)
    if (enterDepth === 0) dropHover.value = false
  }

  const handleDrop = (event: DragEvent) => {
    resetHover()
    if (isSongCartDrag()) {
      event.preventDefault()
      event.stopPropagation()
      void performSongCartDrop({ kind: 'player' })
      return
    }
    if (!isPlainSongDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    const resolved = resolveDraggedSong()
    if (!resolved) return
    try {
      emitter.emit('waveform-preview:stop', { reason: 'switch' })
    } catch {}
    if (
      !isNeteasePreviewUrl(resolved.song.filePath) &&
      !isNeteasePendingPath(resolved.song.filePath)
    ) {
      queueMainPlayerPlayingAnalysis(runtime, resolved.song.filePath)
    }
    selectBrowserSong(runtime, resolved.listUuid, resolved.listData, resolved.song)
  }

  return {
    playerDropHover: dropHover,
    handlePlayerDragEnter: handleDragEnter,
    handlePlayerDragOver: handleDragOver,
    handlePlayerDragLeave: handleDragLeave,
    handlePlayerDrop: handleDrop
  }
}
