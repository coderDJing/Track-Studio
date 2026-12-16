import { afterEach, expect, it, vi } from 'vitest'
import { deleteSourceTracksAfterWrite, getDjSourceRecycleMessages } from './djWriteSourceRetention'

vi.mock('@renderer/components/choiceDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: { count: number }) => (values ? `${key}=${values.count}` : key)
}))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit: vi.fn() } }))

afterEach(() => vi.unstubAllGlobals())

it('handles both SET and ordinary files and counts custody separately from recycling', async () => {
  const setFile = '/library/set.wav'
  const localFile = '/library/local.wav'
  const failedFile = '/library/failed.wav'
  const custodyFile = '/library/retained.wav'
  const setItems = [
    { itemId: 'set-a', filePath: setFile },
    { itemId: 'not-exported', filePath: '/library/not-exported.wav' }
  ]
  const recyclePlan = { libraryDir: '/library', files: [] }
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({
      success: 1,
      failed: 0,
      recycledCount: 0,
      retained: 1,
      removedSetItemIds: ['set-a']
    })
    .mockResolvedValueOnce({
      success: 2,
      failed: 0,
      skipped: 1,
      recycledCount: 1,
      retained: 1,
      removedPaths: [localFile, custodyFile]
    })
  vi.stubGlobal('window', {
    electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
  })
  const result = await deleteSourceTracksAfterWrite({
    sourceFilePaths: [setFile, localFile, failedFile, custodyFile],
    setItems,
    recyclePlan
  })

  expect(invoke.mock.calls).toEqual([
    ['setList:recycle-item-files', { items: [setItems[0]], recyclePlan }],
    ['delSongsAwaitable', { filePaths: [localFile, failedFile, custodyFile], recyclePlan }]
  ])
  expect(result).toEqual({
    removedPaths: [localFile, custodyFile],
    removedSetItemIds: ['set-a'],
    recycledCount: 1,
    retained: 2,
    failed: 1
  })
  expect(getDjSourceRecycleMessages(result)).toEqual([
    'rekordboxDesktop.deleteSourceSuccessCount=1',
    'rekordboxDesktop.deleteSourceRetainedCount=2',
    'rekordboxDesktop.deleteSourceFailedCount=1'
  ])
})

it('groups cross-playlist smart filter files by their own songListPath when recycling after DJ write', async () => {
  const trackA = '/library/a/one.wav'
  const trackB = '/library/b/two.wav'
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({
      success: 1,
      failed: 0,
      recycledCount: 1,
      removedPaths: [trackA]
    })
    .mockResolvedValueOnce({
      success: 1,
      failed: 0,
      recycledCount: 1,
      removedPaths: [trackB]
    })
  vi.stubGlobal('window', {
    electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
  })

  const result = await deleteSourceTracksAfterWrite({
    sourceFilePaths: [trackA, trackB],
    deletePayload: {
      songListPathByFilePath: {
        [trackA]: 'library/FilterLibrary/PlaylistA',
        [trackB]: 'library/FilterLibrary/PlaylistB'
      }
    }
  })

  expect(invoke.mock.calls).toEqual([
    [
      'delSongsAwaitable',
      {
        filePaths: [trackA],
        songListPath: 'library/FilterLibrary/PlaylistA',
        recyclePlan: undefined
      }
    ],
    [
      'delSongsAwaitable',
      {
        filePaths: [trackB],
        songListPath: 'library/FilterLibrary/PlaylistB',
        recyclePlan: undefined
      }
    ]
  ])
  expect(result).toEqual({
    removedPaths: [trackA, trackB],
    removedSetItemIds: [],
    recycledCount: 2,
    retained: 0,
    failed: 0
  })
})
