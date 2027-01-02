import type { Ref } from 'vue'
import type { IPioneerPlaylistTreeNode } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { openDjPlaylist } from '@renderer/utils/djPlaylist'
import { openUsbImport } from '@renderer/utils/openUsbImport'
import emitter from '@renderer/utils/mitt'
import { useExternalPlaylistContextMenu } from '@renderer/composables/externalLibrary/useExternalPlaylistContextMenu'
import { findNodeById } from '@renderer/composables/rekordboxDesktop/useRekordboxTreeUtils'
import { openCompatibility } from '../librarySelectArea/usbCompatibility/openCompatibility'
import type { CatalogSource } from '@shared/usbCompatibilityCatalog'

export function usePioneerPlaylistPaneNavigation(params: {
  runtime: ReturnType<typeof useRuntimeStore>
  treeNodes: Ref<IPioneerPlaylistTreeNode[]>
  isBusy: () => boolean
  isEditable: () => boolean
  shouldSuppressClick: () => boolean
}) {
  const { runtime } = params
  const { contextMenuNodeId, showNodeContextMenu: showSourceMenu } =
    useExternalPlaylistContextMenu()
  const showNodeContextMenu: typeof showSourceMenu = async (nodeId, args) => {
    const sourceKey = runtime.pioneerDeviceLibrary.selectedSourceKey
    const node = findNodeById(params.treeNodes.value, nodeId)
    const source = runtime.pioneerDeviceLibrary
    const kind = source.selectedLibraryType
    const check: CatalogSource | undefined =
      node &&
      node.id > 0 &&
      !node.isFolder &&
      !node.isHistory &&
      !node.isAllTracks &&
      !node.isPlayHistory &&
      !node.isPlayHistoryNotice &&
      !node.isSmartPlaylist &&
      source.selectedSourceKind === 'usb' &&
      (kind === 'deviceLibrary' || kind === 'oneLibrary')
        ? {
            rootPath: source.selectedSourceRootPath,
            usbUuid: source.usbUuid ?? '',
            libraryType: kind,
            playlistId: node.id
          }
        : undefined
    const result = await showSourceMenu(nodeId, {
      ...args,
      menuArr:
        node && !node.isPlayHistoryNotice
          ? [
              [{ menuName: 'playlist.showInLeftPane' }, { menuName: 'playlist.showInRightPane' }],
              ...(check
                ? [
                    [
                      { menuName: 'tracks.importTracks' as const },
                      { menuName: 'usbCompatibility.title' as const }
                    ]
                  ]
                : []),
              ...args.menuArr
            ]
          : args.menuArr
    })
    if (sourceKey !== runtime.pioneerDeviceLibrary.selectedSourceKey) return 'cancel'
    if (result !== 'cancel' && result.menuName === 'tracks.importTracks' && check) {
      const { rootPath, libraryType, playlistId } = check
      await openUsbImport({ rootPath, libraryType, playlistId })
      return 'cancel'
    }
    if (result !== 'cancel' && result.menuName === 'usbCompatibility.title' && check && node) {
      await openCompatibility(check, source.selectedSourceName + ' / ' + node.name)
      return 'cancel'
    }
    if (
      result !== 'cancel' &&
      (result.menuName === 'playlist.showInLeftPane' ||
        result.menuName === 'playlist.showInRightPane')
    ) {
      openDjPlaylist(
        runtime,
        nodeId,
        result.menuName === 'playlist.showInLeftPane' ? 'left' : 'right'
      )
      return 'cancel'
    }
    return result
  }
  const selectPlaylist = (node: IPioneerPlaylistTreeNode) => {
    if (
      params.shouldSuppressClick() ||
      params.isBusy() ||
      node.isPlayHistoryNotice ||
      (node.isSmartPlaylist && !node.canBrowseSmartPlaylist)
    )
      return
    openDjPlaylist(runtime, node.id)
    if (
      params.isEditable() &&
      !node.isFolder &&
      runtime.pioneerDeviceLibrary.selectedPlaylistId === node.id
    ) {
      emitter.emit('dj-library:refresh-selected-playlist', {
        sourceKey: runtime.pioneerDeviceLibrary.selectedSourceKey,
        playlistId: node.id
      })
      return
    }
    runtime.pioneerDeviceLibrary.selectedPlaylistId = node.id
  }
  return { contextMenuNodeId, showNodeContextMenu, selectPlaylist }
}
