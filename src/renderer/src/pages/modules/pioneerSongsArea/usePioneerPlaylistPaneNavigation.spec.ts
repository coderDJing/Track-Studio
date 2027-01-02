import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDjPlaylist } from '@renderer/utils/djPlaylist'
import emitter from '@renderer/utils/mitt'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IPioneerPlaylistTreeNode } from '../../../../../types/globals'
import { usePioneerPlaylistPaneNavigation } from './usePioneerPlaylistPaneNavigation'

const { openUsbImport, showMenu } = vi.hoisted(() => ({
  openUsbImport: vi.fn(),
  showMenu: vi.fn()
}))
vi.mock('@renderer/utils/openUsbImport', () => ({ openUsbImport }))
vi.mock('@renderer/utils/djPlaylist', () => ({
  openDjPlaylist: vi.fn()
}))
vi.mock('@renderer/utils/mitt', () => ({
  default: {
    emit: vi.fn()
  }
}))
vi.mock('@renderer/composables/externalLibrary/useExternalPlaylistContextMenu', () => ({
  useExternalPlaylistContextMenu: () => ({
    contextMenuNodeId: ref(undefined),
    showNodeContextMenu: showMenu
  })
}))

describe('usePioneerPlaylistPaneNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    showMenu.mockResolvedValue('cancel')
  })

  it('imports into the clicked USB playlist only and omits the action on history and folders', async () => {
    const runtime = {
      pioneerDeviceLibrary: {
        selectedSourceKey: 'usb-1',
        selectedSourceKind: 'usb',
        selectedSourceRootPath: 'E:/',
        selectedLibraryType: 'deviceLibrary'
      }
    } as unknown as ReturnType<typeof useRuntimeStore>
    const node: IPioneerPlaylistTreeNode = {
      id: 3,
      parentId: 0,
      name: 'Set',
      isFolder: false,
      order: 1,
      sortOrder: 1,
      children: []
    }
    const { showNodeContextMenu } = usePioneerPlaylistPaneNavigation({
      runtime,
      treeNodes: ref([
        node,
        { ...node, id: 4, isFolder: true },
        { ...node, id: 5, isHistory: true }
      ]),
      isBusy: () => false,
      isEditable: () => true,
      shouldSuppressClick: () => false
    })
    const args = { menuArr: [], clickEvent: {} as MouseEvent }
    showMenu.mockResolvedValueOnce({ menuName: 'tracks.importTracks' })
    expect(await showNodeContextMenu(3, args)).toBe('cancel')
    expect(showMenu.mock.lastCall?.[1].menuArr.flat()).toContainEqual({
      menuName: 'tracks.importTracks'
    })
    expect(openUsbImport).toHaveBeenCalledExactlyOnceWith({
      rootPath: 'E:/',
      libraryType: 'deviceLibrary',
      playlistId: 3
    })
    for (const id of [4, 5]) {
      await showNodeContextMenu(id, args)
      expect(showMenu.mock.lastCall?.[1].menuArr.flat()).not.toContainEqual({
        menuName: 'tracks.importTracks'
      })
    }
  })

  it('allows selecting a folder node to display its aggregated tracks', () => {
    const runtime = {
      pioneerDeviceLibrary: {
        selectedSourceKey: 'usb-1',
        selectedPlaylistId: 0
      }
    } as unknown as ReturnType<typeof useRuntimeStore>
    const folderNode: IPioneerPlaylistTreeNode = {
      id: 42,
      parentId: 0,
      name: 'House',
      isFolder: true,
      order: 1,
      sortOrder: 1,
      children: []
    }
    const { selectPlaylist } = usePioneerPlaylistPaneNavigation({
      runtime,
      treeNodes: ref([folderNode]),
      isBusy: () => false,
      isEditable: () => true,
      shouldSuppressClick: () => false
    })

    selectPlaylist(folderNode)

    expect(openDjPlaylist).toHaveBeenCalledWith(runtime, 42)
    expect(runtime.pioneerDeviceLibrary.selectedPlaylistId).toBe(42)
    expect(emitter.emit).not.toHaveBeenCalled()
  })
})
