import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { onScopeDispose, ref, type Ref } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IPioneerPlaylistTreeNode, ISongInfo } from 'src/types/globals'
import { isEditablePioneerUsbSong } from '@renderer/utils/pioneerUsbEditing'
import { prepareAndApplyPioneerUsbWrite } from '@renderer/utils/pioneerUsbWrite'
import { openUsbImport } from '@renderer/utils/openUsbImport'
import { isUsbImportDrag, usbImportDropFiles } from '@renderer/utils/usbImportDrop'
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
  const isTarget = (node: IPioneerPlaylistTreeNode) =>
    params.enabled.value &&
    !pending.value &&
    !params.runtime.isProgressing &&
    !node.isAllTracks &&
    !node.isHistory &&
    !node.isPlayHistory &&
    !node.isPlayHistoryNotice &&
    !node.isFolder &&
    !node.isSmartPlaylist &&
    node.id > 0
  const importLibrary = (event: DragEvent) => {
    const type = params.libraryType.value
    if (
      (type === 'deviceLibrary' || type === 'oneLibrary') &&
      isUsbImportDrag(event, params.runtime)
    )
      return type
  }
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
    if (!params.enabled.value) return false
    const library = importLibrary(event)
    if (!params.runtime.songDragActive && !library) return false
    targetId.value = isTarget(node) && (library || resolveSongs().length) ? node.id : null
    if (event.dataTransfer) event.dataTransfer.dropEffect = targetId.value ? 'copy' : 'none'
    return true
  }
  const drop = async (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    if (!params.enabled.value) return false
    const library = importLibrary(event)
    if (!params.runtime.songDragActive && !library) return false
    targetId.value = null
    if (!isTarget(node)) return true
    const rootPath = params.rootPath.value
    if (library) {
      const filePaths = usbImportDropFiles(event, params.runtime)
      if (!filePaths.length) return true
      pending.value = true
      try {
        await openUsbImport({ rootPath, libraryType: library, playlistId: node.id, filePaths })
      } finally {
        pending.value = false
      }
      return true
    }
    const songs = resolveSongs()
    if (!songs.length) return true
    const source = songs[0].pioneerUsbSource!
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
