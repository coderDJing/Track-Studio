// Run: pnpm exec vitest run src/main/runWithConcurrency.spec.ts
import { expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { ipcMain, type BrowserWindow } from 'electron'
import { runWithConcurrency, waitForUserDecision } from './utils'

vi.mock('electron', async () => ({ ipcMain: new (await import('node:events')).EventEmitter() }))
vi.mock('./store', () => ({ default: {} }))
vi.mock('./libraryTreeDb', () => ({}))
vi.mock('./services/cacheMaintenance', () => ({}))
vi.mock('./mixtapeDb', () => ({}))
vi.mock('./coreLibraries', () => ({}))
vi.mock('./netease/tree', () => ({}))
vi.mock('./services/hiddenFileOperation', () => ({}))

const diskFull = Object.assign(new Error('disk full'), { code: 'ENOSPC' })

it.each([{}, { stopOnENOSPC: false }])(
  'finishes noninteractive disk-full batches',
  async (options) => {
    const full = vi.fn().mockRejectedValue(diskFull)
    const result = await runWithConcurrency([full, async () => 'copied'], options)
    expect(full).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ success: 1, failed: 1, skipped: 0, hasENOSPC: true })
    expect(result.results).toEqual([diskFull, 'copied'])
  }
)

it.each(['cancel', 'resume'] as const)(
  'shares one decision across concurrent failures on %s',
  async (choice) => {
    const full = vi
      .fn()
      .mockRejectedValueOnce(diskFull)
      .mockRejectedValueOnce(diskFull)
      .mockResolvedValue('retried')
    const last = vi.fn().mockResolvedValue('last')
    const onInterrupted = vi.fn(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve))
      return choice
    })
    const run = await runWithConcurrency([full, full, last], { concurrency: 2, onInterrupted })
    expect(onInterrupted).toHaveBeenCalledTimes(1)
    if (choice === 'cancel') {
      expect(run).toMatchObject({ success: 0, failed: 2, skipped: 1 })
      expect(last).not.toHaveBeenCalled()
    } else {
      expect(run.results).toEqual(['retried', 'retried', 'last'])
      expect(run).toMatchObject({ success: 3, failed: 0, skipped: 0 })
    }
  }
)

it('cancels an interruption when its window is missing or its renderer exits', async () => {
  const counts = { total: 1, done: 0, running: 1, pending: 0 }
  expect(await waitForUserDecision(null, 'test', 'importSongs', counts)).toBe('cancel')
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
  const win = { isDestroyed: () => false, webContents: contents } as unknown as BrowserWindow
  const pending = waitForUserDecision(win, 'test', 'importSongs', counts)
  contents.emit('render-process-gone')
  expect(await pending).toBe('cancel')
  expect(contents.listenerCount('destroyed')).toBe(0)
})

it('routes decisions separately when simultaneous callers have the same batch ID', async () => {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
  const win = { isDestroyed: () => false, webContents: contents } as unknown as BrowserWindow
  const counts = { total: 1, done: 0, running: 1, pending: 0 }
  const first = waitForUserDecision(win, 'same', 'copySongs', counts)
  const second = waitForUserDecision(win, 'same', 'copySongs', counts)
  const ids = contents.send.mock.calls.map(([, payload]) => payload.batchId)
  expect(ids[0]).not.toBe(ids[1])
  ipcMain.emit('file-op-control', {}, { batchId: ids[1], action: 'cancel' })
  ipcMain.emit('file-op-control', {}, { batchId: ids[0], action: 'resume' })
  expect(await Promise.all([first, second])).toEqual(['resume', 'cancel'])
})
