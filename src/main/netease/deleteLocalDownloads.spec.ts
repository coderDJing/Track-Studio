import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { protectSetReferencedFilesForDeletion } from '../ipc/setListHandlers'
import { deleteLocalDownloads } from './deleteLocalDownloads'

const mocks = vi.hoisted(() => ({
  protect: vi.fn<typeof protectSetReferencedFilesForDeletion>(),
  getLocalFilePath: vi.fn<(songId: string) => string | null>(),
  deleteLocalFile:
    vi.fn<(songId: string, checkedPath: string | null) => Promise<{ removed: boolean }>>(),
  clearTrackCache: vi.fn(),
  logError: vi.fn()
}))

vi.mock('../ipc/setListHandlers', () => ({
  normalizeSetFilePathKey: (filePath: string) => filePath,
  protectSetReferencedFilesForDeletion: mocks.protect
}))
vi.mock('./library', () => ({
  getLocalFilePath: mocks.getLocalFilePath,
  deleteLocalFile: mocks.deleteLocalFile
}))
vi.mock('../services/cacheMaintenance', () => ({ clearTrackCache: mocks.clearTrackCache }))
vi.mock('../log', () => ({ log: { error: mocks.logError } }))

const filePath = (songId: string) => `/music/.store/${songId}.mp3`

describe('deleting NetEase downloads used by SET playlists', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getLocalFilePath.mockImplementation(filePath)
    mocks.deleteLocalFile.mockResolvedValue({ removed: true })
  })

  it('keeps a download and its caches when its SET move fails in a mixed batch', async () => {
    mocks.protect.mockResolvedValue({
      protectedFiles: [
        {
          filePath: filePath('1'),
          movedTo: filePath('1'),
          playlists: ['Set A'],
          success: false,
          error: 'disk full'
        },
        {
          filePath: filePath('2'),
          movedTo: '/music/__set_custody__/2.mp3',
          playlists: ['Set A'],
          success: true
        }
      ],
      unprotectedFiles: [filePath('3')]
    })

    await expect(deleteLocalDownloads(['1', '2', '3'])).resolves.toEqual({
      requested: 3,
      removed: 2,
      setProtectionFailed: 1
    })
    expect(mocks.protect).toHaveBeenCalledWith(['1', '2', '3'].map(filePath))
    expect(mocks.deleteLocalFile.mock.calls).toEqual([
      ['2', filePath('2')],
      ['3', filePath('3')]
    ])
    expect(mocks.clearTrackCache.mock.calls).toEqual([[filePath('2')], [filePath('3')]])
  })

  it('keeps the batch when SET protection throws before returning results', async () => {
    mocks.protect.mockRejectedValue(new Error('custody directory unavailable'))

    await expect(deleteLocalDownloads(['1', '2'])).resolves.toEqual({
      requested: 2,
      removed: 0,
      setProtectionFailed: 2
    })
    expect(mocks.deleteLocalFile).not.toHaveBeenCalled()
    expect(mocks.clearTrackCache).not.toHaveBeenCalled()
  })
})
