import { expect, it, vi } from 'vitest'
import { registerCollectionHealthHandlers } from './collectionHealthHandlers'

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, payload: unknown) => unknown>()
  return {
    handlers,
    send: vi.fn(),
    quality: vi.fn(),
    preview: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn()
  }
})
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, callback: (event: unknown, payload: unknown) => unknown) =>
      mocks.handlers.set(channel, callback)
  }
}))
vi.mock('../window/mainWindow', () => ({
  default: { instance: { isDestroyed: () => false, webContents: { send: mocks.send } } }
}))
vi.mock('../services/libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('../services/collectionHealth/duplicateCueReview', () => ({}))
vi.mock('../services/collectionHealth/unifyGenreTags', () => ({}))
vi.mock('../services/collectionHealth/actions', () => ({}))
vi.mock('../services/collectionHealth/scan', () => ({
  setCollectionHealthSnapshotSender: vi.fn(),
  controlCollectionHealthQuality: mocks.quality,
  stopCollectionHealthScan: mocks.stop
}))

it('rejects malformed quality requests without expanding an empty selection to the entire library', () => {
  registerCollectionHealthHandlers()
  const run = mocks.handlers.get('collection-health:quality')!
  for (const request of [
    undefined,
    { requestId: 1, action: 'invalid' },
    { requestId: '1', action: 'start' },
    { requestId: 1, action: 'recheck', tracks: [] },
    { requestId: 1, action: 'start', tracks: [{ filePath: '/other.wav' }] }
  ])
    expect(run({}, request)).toBeNull()
  expect(mocks.quality).not.toHaveBeenCalled()
  for (const action of ['start', 'recheck', 'cancel', 'snapshot']) {
    run({}, { requestId: 1, action })
    expect(mocks.quality).toHaveBeenLastCalledWith({ requestId: 1, action })
  }
})
vi.mock('../services/collectionHealth/coverLookup', () => ({
  previewCollectionHealthCovers: mocks.preview,
  cancelCollectionHealthCoverOp: mocks.cancel
}))

it('dismisses the original progress row if cover work ends before completing', async () => {
  registerCollectionHealthHandlers()
  mocks.preview.mockImplementationOnce(async (_payload, report) => {
    report(0, 3)
    report(1, 3)
    return { cancelled: true }
  })
  const preview = mocks.handlers.get('collection-health:preview-covers')!
  await expect(
    preview({}, { requestId: 2, tracks: [{ listRoot: '/music', filePath: '/music/song.mp3' }] })
  ).resolves.toEqual({ cancelled: true })
  const id = mocks.send.mock.calls[0][1].id
  expect(mocks.send).toHaveBeenNthCalledWith(
    1,
    'progressSet',
    expect.objectContaining({ id, isInitial: true, dismiss: false })
  )
  expect(mocks.send).toHaveBeenLastCalledWith(
    'progressSet',
    expect.objectContaining({ id, dismiss: true })
  )
})

it('only cancels cover work when the owner of the scan stops it', () => {
  registerCollectionHealthHandlers()
  const stop = mocks.handlers.get('collection-health:stop')!
  expect(stop({}, {})).toBe(false)
  expect(mocks.stop).not.toHaveBeenCalled()
  mocks.stop.mockReturnValueOnce(false).mockReturnValueOnce(true)
  expect(stop({}, { clientToken: 'old' })).toBe(false)
  expect(mocks.cancel).not.toHaveBeenCalled()
  expect(stop({}, { clientToken: 'new' })).toBe(true)
  expect(mocks.stop).toHaveBeenCalledWith(undefined, 'new')
  expect(mocks.cancel).toHaveBeenCalledTimes(1)
})
