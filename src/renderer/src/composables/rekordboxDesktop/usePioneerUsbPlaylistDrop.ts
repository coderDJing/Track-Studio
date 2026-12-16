import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { onScopeDispose, ref, type Ref } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IPioneerPlaylistTreeNode, ISongInfo } from 'src/types/globals'
import { isEditablePioneerUsbSong } from '@renderer/utils/pioneerUsbEditing'
import { prepareAndApplyPioneerUsbWrite } from '@renderer/utils/pioneerUsbWrite'
import emitter from '@renderer/utils/mitt'

export const usePioneerUsbPlaylistDrop = (params: {
  runtime: ReturnType<typeof useRuntimeStore>
  enabled: Ref<boolean>
  rootPath: Ref<string>
  libraryType: Ref<string>
}) => {
  const targetId = ref<number | null>(null)
  const pending = ref(false)
  const resolveSongs = (): ISongInfo[] => {
    const songs = params.runtime.externalLibraryDrag?.selected
    if (
      !songs?.length ||
      songs.some(
        (song) =>
          !isEditablePioneerUsbSong(song) ||
          !sameRendererFilePath(song.pioneerUsbSource?.rootPath, params.rootPath.value) ||
          song.pioneerUsbSource?.libraryType !== params.libraryType.value
      )
    )
      return []
    return songs
  }
  const accepts = (node: IPioneerPlaylistTreeNode) =>
    params.enabled.value &&
    !pending.value &&
    params.runtime.songDragActive &&
    !node.isAllTracks &&
    !node.isHistory &&
    !node.isFolder &&
    !node.isSmartPlaylist &&
    node.id > 0 &&
    resolveSongs().length > 0
  const clearTarget = () => {
    targetId.value = null
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('dragend', clearTarget, true)
    window.addEventListener('drop', clearTarget)
    window.addEventListener('blur', clearTarget)
    onScopeDispose(() => {
      window.removeEventListener('dragend', clearTarget, true)
      window.removeEventListener('drop', clearTarget)
      window.removeEventListener('blur', clearTarget)
      targetId.value = null
    }, true)
  }
  const dragOver = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    if (!params.enabled.value || !params.runtime.songDragActive) return false
    targetId.value = accepts(node) ? node.id : null
    if (event.dataTransfer) event.dataTransfer.dropEffect = targetId.value ? 'copy' : 'none'
    return true
  }
  const drop = async (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    if (!params.enabled.value || !params.runtime.songDragActive) return false
    targetId.value = null
    if (!accepts(node)) return true
    const songs = resolveSongs()
    const source = songs[0].pioneerUsbSource!
    const rootPath = params.rootPath.value
    const libraryType = source.libraryType
    pending.value = true
    try {
      const result = await prepareAndApplyPioneerUsbWrite(
        {
          rootPath,
          usbUuid: source.usbUuid,
          libraryType,
          operation: {
            kind: 'add-to-playlist',
            playlistId: node.id,
            trackIds: songs.map((song) => song.pioneerUsbSource!.trackId)
          }
        },
        node.name
      )
      if (result) emitter.emit('pioneerUsb/changed', { rootPath, analysisUnchanged: true })
    } finally {
      pending.value = false
    }
    return true
  }
  return { targetId, pending, dragOver, drop }
}
