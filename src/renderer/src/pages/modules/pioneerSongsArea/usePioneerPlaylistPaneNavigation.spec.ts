import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDjPlaylist } from '@renderer/utils/djPlaylist'
import emitter from '@renderer/utils/mitt'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IPioneerPlaylistTreeNode } from '../../../../../types/globals'
import { usePioneerPlaylistPaneNavigation } from './usePioneerPlaylistPaneNavigation'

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
    showNodeContextMenu: vi.fn().mockResolvedValue('cancel')
  })
}))

describe('usePioneerPlaylistPaneNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
