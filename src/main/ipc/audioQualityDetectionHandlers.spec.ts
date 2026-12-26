// pnpm exec vitest run src/main/ipc/audioQualityDetectionHandlers.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import path from 'node:path'
import type { AudioQualityUpdate, CollectionHealthQuality } from '../../shared/collectionHealth'
import { mainFilePathKey } from '../filePathComparison'
import { registerAudioQualityDetectionHandlers } from './audioQualityDetectionHandlers'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload: unknown) => Promise<AudioQualityUpdate[]>>(),
  send: vi.fn(),
  read: vi.fn(),
  measure: vi.fn(),
  subscribe: vi.fn<(sender: (db: object, update: AudioQualityUpdate) => void) => void>(),
  current: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (
      channel: string,
      callback: (event: unknown, payload: unknown) => Promise<AudioQualityUpdate[]>
    ) => mocks.handlers.set(channel, callback)
  }
}))
vi.mock('../window/mainWindow', () => ({
  default: {
    instance: {
      isDestroyed: () => false,
      webContents: { send: mocks.send, isDestroyed: () => false }
    }
  }
}))
vi.mock('../libraryDb', () => ({ isCurrentLibraryDb: mocks.current }))
vi.mock('../services/audioQualityDetection/cache', () => ({
  detectQuality: mocks.measure,
  readQualitySummaries: mocks.read,
  setAudioQualityUpdateSender: mocks.subscribe
}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))

const file = path.resolve('demo.wav')
const second = path.resolve('missing.wav')
const quality: CollectionHealthQuality = { overall: 'looksOk', checks: [], cutoffHz: null }
const event = { sender: { isDestroyed: () => false } }
beforeEach(() => {
  vi.clearAllMocks()
  registerAudioQualityDetectionHandlers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('never decodes on lookup and only returns requested cache hits once per physical path', async () => {
  const cached = mocks.handlers.get('audio:quality:cached')!
  mocks.read.mockResolvedValue(new Map([[mainFilePathKey(file), quality]]))
  for (const filePaths of [null, [], ['relative.wav'], [1], [file + '\0'], Array(257).fill(file)]) {
    expect(await cached(event, { filePaths })).toEqual([])
  }
  expect(mocks.read).not.toHaveBeenCalled()
  expect(await cached(event, { filePaths: [file, file, second] })).toEqual([
    { filePath: file, quality }
  ])
  expect(mocks.read.mock.calls[0][0]).toEqual([file, second])
  expect(mocks.measure).not.toHaveBeenCalled()
})

it('coalesces the latest results by path and never publishes results from the previous library', () => {
  vi.useFakeTimers()
  const publish = mocks.subscribe.mock.calls[0][0]
  const db = {}
  mocks.current.mockImplementation((active: object) => active === db)
  publish(db, { filePath: file, quality })
  publish(db, { filePath: file, quality: null })
  publish(db, { filePath: second, quality })
  vi.advanceTimersByTime(299)
  expect(mocks.send).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(mocks.send).toHaveBeenCalledWith('audio:quality:changed', [
    { filePath: file, quality: null },
    { filePath: second, quality }
  ])
  publish({}, { filePath: file, quality })
  vi.advanceTimersByTime(300)
  expect(mocks.send).toHaveBeenCalledTimes(1)
})
