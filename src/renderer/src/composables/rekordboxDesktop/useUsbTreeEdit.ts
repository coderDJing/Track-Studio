import { computed } from 'vue'
import type { UsbTreeEdit } from '@shared/pioneerUsbSync'
import type { IPioneerPlaylistTreeNode } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { clearRekordboxSourceCachesByKind } from '@renderer/utils/rekordboxLibraryCache'
import {
  prepareAndApplyPioneerUsbWrite,
  showPioneerUsbWriteError
} from '@renderer/utils/pioneerUsbWrite'
import { t } from '@renderer/utils/translate'
import { findNodeById, type MoveTreeNodeResult } from './useRekordboxTreeUtils'

export function useUsbTreeEdit(
  runtime: ReturnType<typeof useRuntimeStore>,
  external: () => boolean,
  run: <T>(task: () => Promise<T>) => Promise<T>
) {
  const enabled = computed(() => {
    const library = runtime.pioneerDeviceLibrary
    return (
      !external() &&
      library.selectedSourceKind === 'usb' &&
      (library.selectedLibraryType === 'oneLibrary' ||
        library.selectedLibraryType === 'deviceLibrary')
    )
  })
  async function save(edit: UsbTreeEdit | { type: 'delete'; id: number; name: string }) {
    const {
      selectedSourceRootPath: rootPath,
      selectedLibraryType: libraryType,
      usbUuid,
      selectedSourceKey: key
    } = runtime.pioneerDeviceLibrary
    if (
      !enabled.value ||
      !rootPath ||
      (libraryType !== 'oneLibrary' && libraryType !== 'deviceLibrary')
    )
      return false
    return run(async () => {
      const result = await prepareAndApplyPioneerUsbWrite(
        {
          rootPath,
          libraryType,
          usbUuid,
          operation:
            edit.type === 'delete'
              ? { kind: 'delete-playlist', playlistId: edit.id, deleteExclusiveTracks: false }
              : { kind: 'edit-tree', edit }
        },
        edit.type === 'delete' ? edit.name : t('pioneer.playlists')
      )
      if (!result) return false
      clearRekordboxSourceCachesByKind('usb')
      try {
        const { treeNodes } = (await window.electron.ipcRenderer.invoke(
          'pioneer-device-library:load-tree',
          rootPath,
          libraryType,
          usbUuid
        )) as { treeNodes: IPioneerPlaylistTreeNode[] }
        const library = runtime.pioneerDeviceLibrary
        if (library.selectedSourceKey !== key || library.selectedLibraryType !== libraryType)
          return true
        library.treeNodes = treeNodes
        if (library.selectedPlaylistId && !findNodeById(treeNodes, library.selectedPlaylistId))
          library.selectedPlaylistId = 0
        if (edit.type === 'create' && !edit.isFolder) {
          const siblings = edit.parentId
            ? findNodeById(treeNodes, edit.parentId)?.children
            : treeNodes
          const created = siblings?.find((row) => row.name === edit.name.trim() && !row.isFolder)
          if (created) library.selectedPlaylistId = created.id
        }
      } catch (error) {
        await showPioneerUsbWriteError(error, t('pioneerUsb.refreshFailureTitle'))
      }
      return true
    })
  }
  async function move(moved: MoveTreeNodeResult) {
    const siblings = moved.parentId
      ? findNodeById(moved.nodes, moved.parentId)?.children
      : moved.nodes
    const actual = siblings?.filter((row) => !row.isHistory && !row.isAllTracks)
    const index = actual?.findIndex((row) => row.id === moved.playlistId) ?? -1
    if (!actual || index < 0) return
    await save({
      type: 'move',
      id: moved.playlistId,
      expectedName: actual[index].name,
      parentId: moved.parentId,
      beforeId: actual[index + 1]?.id
    })
  }
  return { enabled, save, move }
}
