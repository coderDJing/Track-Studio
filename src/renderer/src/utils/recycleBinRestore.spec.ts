import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RecycleBinRestoreSummary } from '@shared/recycleBin'
import type { useRuntimeStore } from '../stores/runtime'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  library: vi.fn(),
  playlist: vi.fn(),
  apply: vi.fn(),
  invoke: vi.fn()
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: mocks.confirm }))
vi.mock('@renderer/components/choiceDialog', () => ({ default: mocks.library }))
vi.mock('@renderer/components/selectSongListDialog', () => ({ default: mocks.playlist }))
vi.mock('./recycleBinActions', () => ({ applyRecycleBinRemoval: mocks.apply }))
vi.mock('./translate', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? key + JSON.stringify(params) : key
}))

import { describeRecycleBinRestore, restoreRecycleBinSelection } from './recycleBinRestore'
const summary = (options: Partial<RecycleBinRestoreSummary>): RecycleBinRestoreSummary => ({
  total: 0,
  restored: 0,
  failed: 0,
  missingFile: 0,
  missingPlaylist: 0,
  missingRecord: 0,
  removedPaths: [],
  playlistUuids: [],
  failedPaths: [],
  missingPlaylistPaths: [],
  renamedPaths: [],
  ...options
})
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', {
    electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke: mocks.invoke } }
  })
})
afterEach(() => vi.unstubAllGlobals())

it('restores only files with missing original playlists to an explicitly selected replacement', async () => {
  const runtime = { isProgressing: false } as ReturnType<typeof useRuntimeStore>
  const files = ['/Bin/one.wav', '/Bin/two.wav', '/Bin/failed.wav']
  mocks.invoke
    .mockResolvedValueOnce(
      summary({
        total: 3,
        restored: 1,
        failed: 1,
        missingPlaylist: 1,
        removedPaths: [files[0]],
        failedPaths: [files[2]],
        missingPlaylistPaths: [files[1]],
        playlistUuids: ['original']
      })
    )
    .mockResolvedValueOnce(
      summary({ total: 1, restored: 1, removedPaths: [files[1]], playlistUuids: ['selected'] })
    )
  mocks.confirm.mockResolvedValue('confirm')
  mocks.library.mockResolvedValue('reset')
  mocks.playlist.mockResolvedValue({ uuid: 'selected' })

  const removed = await restoreRecycleBinSelection(runtime, files)
  expect(removed).toEqual(files.slice(0, 2))
  expect(mocks.invoke.mock.calls).toEqual([
    ['recycleBin:restore', { filePaths: files }],
    ['recycleBin:restore', { filePaths: [files[1]], targetPlaylistUuid: 'selected' }]
  ])
  expect(mocks.playlist).toHaveBeenCalledWith(
    expect.objectContaining({
      libraryName: 'CuratedLibrary',
      confirmLabel: 'recycleBin.restoreConfirm'
    })
  )
  expect(mocks.apply.mock.calls).toEqual([
    [runtime, [files[0]], ['original']],
    [runtime, [files[1]], ['selected']]
  ])
  expect(runtime.isProgressing).toBe(false)
})

it('shows a single renamed track and reports failed files in a partial restore', () => {
  expect(
    describeRecycleBinRestore(
      summary({ total: 1, restored: 1, renamedPaths: ['C:\\Songlist\\one(1).wav'] })
    )
  ).toContain('recycleBin.restoreRenamed{"count":1,"names":"one(1).wav"}')
  expect(
    describeRecycleBinRestore(summary({ total: 2, failed: 1, failedPaths: ['/Bin/problem.wav'] }))
  ).toContain('recycleBin.restoreFailedExamples{"names":"problem.wav"}')
})
