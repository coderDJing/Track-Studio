import { beforeEach, describe, expect, it, vi } from 'vitest'
import confirm from '@renderer/components/confirmDialog'
import selectSongList from '@renderer/components/selectSongListDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { addPioneerPlaylistToExistingSet } from './usePioneerPlaylistImportToSet'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/selectSongListDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: vi.fn(),
    diffLibraryTreeExecuteFileOperation: vi.fn()
  }
}))
vi.mock('@renderer/utils/mitt', () => ({
  default: {
    emit: vi.fn()
  }
}))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key
}))

const source = {
  rootPath: 'E:\\',
  usbUuid: 'usb-1',
  libraryType: 'deviceLibrary' as const,
  playlistId: 12,
  playlistName: 'Warmup'
}

const createRuntime = () =>
  ({
    isProgressing: false,
    selectSongListDialogShow: false,
    setting: { platform: 'win32' },
    platform: 'win32',
    libraryTree: { children: [] }
  }) as unknown as ReturnType<typeof useRuntimeStore>

describe('addPioneerPlaylistToExistingSet', () => {
  const invokeMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke: invokeMock
        }
      }
    })
  })

  it('appends USB playlist tracks to an existing SET playlist and emits refresh events', async () => {
    const runtime = createRuntime()
    vi.mocked(selectSongList).mockResolvedValue({ uuid: 'set-1' })
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockReturnValue({
      uuid: 'set-1',
      dirName: 'Club Night',
      type: 'setList'
    } as ReturnType<typeof libraryUtils.getLibraryTreeByUUID>)
    invokeMock.mockResolvedValue({ status: 'imported', count: 8, unreadableCues: 1 })

    await addPioneerPlaylistToExistingSet(runtime, source)

    expect(selectSongList).toHaveBeenCalledWith({ libraryName: 'SetLibrary', actionMode: 'copy' })
    expect(invokeMock).toHaveBeenCalledWith('pioneer-device-library:import-playlist-to-set', {
      ...source,
      playlistUuid: 'set-1'
    })
    expect(emitter.emit).toHaveBeenCalledWith('playlistContentChanged', { uuids: ['set-1'] })
    expect(emitter.emit).toHaveBeenCalledWith('setList/itemsChanged', { uuids: ['set-1'] })
    expect(confirm).toHaveBeenCalledWith({
      title: 'library.addToSet',
      content: [
        'pioneer.usbPlaylistAddedToSetCount:{"name":"Club Night","count":8}',
        'pioneer.usbPlaylistUnreadableCues:{"count":1}'
      ],
      confirmShow: false
    })
    expect(runtime.isProgressing).toBe(false)
  })

  it('returns early without invoking IPC when selection is cancelled', async () => {
    const runtime = createRuntime()
    vi.mocked(selectSongList).mockResolvedValue('cancel')

    await addPioneerPlaylistToExistingSet(runtime, source)

    expect(invokeMock).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('does not delete the existing SET playlist when import reports missing audio', async () => {
    const runtime = createRuntime()
    vi.mocked(selectSongList).mockResolvedValue({ uuid: 'set-1' })
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockReturnValue({
      uuid: 'set-1',
      dirName: 'Club Night',
      type: 'setList'
    } as ReturnType<typeof libraryUtils.getLibraryTreeByUUID>)
    invokeMock.mockResolvedValue({
      status: 'missing',
      count: 1,
      tracks: [{ position: 2, name: 'Track A' }]
    })

    await addPioneerPlaylistToExistingSet(runtime, source)

    expect(libraryUtils.diffLibraryTreeExecuteFileOperation).not.toHaveBeenCalled()
    expect(emitter.emit).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledWith({
      title: 'library.setPackageImportFailedTitle',
      content: ['pioneer.usbPlaylistMissingAudio:{"count":1}', '2. Track A'],
      confirmShow: false
    })
    expect(runtime.isProgressing).toBe(false)
  })

  it('shows unavailable error when selected destination is no longer a setList', async () => {
    const runtime = createRuntime()
    vi.mocked(selectSongList).mockResolvedValue({ uuid: 'missing-set' })
    vi.mocked(libraryUtils.getLibraryTreeByUUID).mockReturnValue(null)

    await addPioneerPlaylistToExistingSet(runtime, source)

    expect(invokeMock).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledWith({
      title: 'library.setPackageImportFailedTitle',
      content: ['library.setDestinationUnavailable'],
      confirmShow: false
    })
  })
})
