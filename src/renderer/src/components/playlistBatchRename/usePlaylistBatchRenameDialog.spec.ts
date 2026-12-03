import { expect, it, vi } from 'vitest'
import { usePlaylistBatchRenameDialog } from './usePlaylistBatchRenameDialog'

vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onMounted: vi.fn(),
  onUnmounted: vi.fn()
}))
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({ setting: { platform: 'darwin' }, platform: 'darwin' })
}))
vi.mock('@renderer/components/choiceDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/inputDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

it('excludes incomplete scans from the rename tracks, then adds them after a complete retry', async () => {
  const first = { uuid: 'first', path: 'library/FilterLibrary/First', name: 'First' }
  const second = { uuid: 'second', path: 'library/FilterLibrary/Second', name: 'Second' }
  const response = (uuid: string, skippedCount = 0) => ({
    songListUUID: uuid,
    scanData: [{ filePath: `/library/${uuid}/track.wav`, fileName: 'track.wav' }],
    perf: { skippedCount, failedCount: 0 }
  })
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(response('first', 1))
    .mockResolvedValueOnce(response('second'))
    .mockResolvedValueOnce(response('first'))
    .mockResolvedValueOnce(response('second'))
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const dialog = usePlaylistBatchRenameDialog({ songLists: [first, second] })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await dialog.scanTracks()
    expect(dialog.failedPlaylists.value).toEqual([first])
    expect(dialog.scannedTrackCount.value).toBe(1)
    await dialog.scanTracks()
    expect(dialog.failedPlaylists.value).toEqual([])
    expect(dialog.scannedTrackCount.value).toBe(2)
  } finally {
    dialog.stopPreviewWork()
    log.mockRestore()
    vi.unstubAllGlobals()
  }
})
