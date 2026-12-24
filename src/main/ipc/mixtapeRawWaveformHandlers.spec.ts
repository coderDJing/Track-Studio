// Run: pnpm exec vitest run src/main/ipc/mixtapeRawWaveformHandlers.spec.ts
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { registerMixtapeRawWaveformHandlers } from './mixtapeRawWaveformHandlers'

const mocks = vi.hoisted(() => ({
  on: vi.fn(),
  handle: vi.fn(),
  findRoot: vi.fn(),
  error: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { on: mocks.on, handle: mocks.handle } }))
vi.mock('../log', () => ({ log: { error: mocks.error } }))
vi.mock('../services/cacheMaintenance', () => ({ findSongListRoot: mocks.findRoot }))
vi.mock('../services/libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('../services/mixtapeRawWaveformQueue', () => ({}))
vi.mock('../services/audioDecodePool', () => ({}))
vi.mock('../libraryCacheDb', () => ({}))
vi.mock('../utils', () => ({}))

it('reports batch and stream initialization failures, detaches the sender and ignores missing files', async () => {
  registerMixtapeRawWaveformHandlers()
  const batch = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'mixtape-waveform-raw:batch'
  )![1]
  const stream = mocks.on.mock.calls.find(
    ([channel]) => channel === 'mixtape-waveform-raw:stream'
  )![1]
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false })
  const error = Object.assign(new Error('denied /private/file'), { code: 'EACCES' })
  mocks.findRoot.mockRejectedValue(error)
  const response = await batch({}, { filePaths: ['first', 'second'] })
  expect(response.items).toEqual([
    { filePath: 'first', data: null },
    { filePath: 'second', data: null }
  ])
  await stream({ sender }, { requestId: 'id', filePath: 'one' })
  expect(sender.listenerCount('destroyed')).toBe(0)
  expect(mocks.error).toHaveBeenCalledWith(
    '[waveform:raw-batch]',
    expect.stringContaining('EACCES')
  )
  expect(mocks.error).toHaveBeenCalledWith(
    '[waveform:stream-open]',
    expect.stringContaining('EACCES')
  )
  mocks.findRoot.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' }))
  await stream({ sender }, { requestId: 'id', filePath: 'two' })
  expect(mocks.error).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('/private/')
})
