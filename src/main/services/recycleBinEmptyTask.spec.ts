// Run: pnpm exec vitest run src/main/services/recycleBinEmptyTask.spec.ts
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { scanRecycleBinDirectory } from './scanRecycleBinDirectory'
import { startRecycleBinEmptyTask, type RecycleBinDeleteSummary } from './recycleBinEmptyTask'

const { scan, remove, removeRecords, list } = vi.hoisted(() => ({
  scan: vi.fn(),
  remove: vi.fn(),
  removeRecords: vi.fn(),
  list: vi.fn()
}))
let root: string
vi.mock('../store', () => ({ default: { databaseDir: '', settingConfig: { audioExt: ['.mp3'] } } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../utils', () => ({ getCoreFsDirName: () => 'RecycleBin' }))
vi.mock('../libraryTreeDb', () => ({ findLibraryNodeByPath: vi.fn() }))
vi.mock('../recycleBinService', () => ({
  getRecycleBinRootAbs: () => root,
  resolveRecycleBinRecordAbsPath: (key: string) => key
}))
vi.mock('../recycleBinDb', () => ({
  deleteRecycleBinRecords: removeRecords,
  listRecycleBinRecords: list
}))
vi.mock('../mixtapeDb', () => ({ listMixtapeFilePathsInUse: () => [] }))
vi.mock('./keyAnalysisQueue', () => ({ cancelKeyAnalysisForPaths: vi.fn() }))
vi.mock('./recycleBinCacheTransferQueue', () => ({ waitForRecycleBinCacheTransfers: vi.fn() }))
vi.mock('./recycleBinDeleteWorker', () => ({
  scanRecycleBinOffMainThread: scan,
  removeRecycleBinDirectoriesOffMainThread: vi.fn(),
  deleteRecycleBinEntriesOffMainThread: remove
}))

beforeEach(async () => {
  vi.resetAllMocks()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-empty-'))
  scan.mockImplementation(scanRecycleBinDirectory)
  list.mockReturnValue([])
  remove.mockResolvedValue([])
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

function run() {
  return new Promise<RecycleBinDeleteSummary>((resolve) => {
    const win = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (_channel: string, payload: { summary: RecycleBinDeleteSummary }) =>
          resolve(payload.summary)
      }
    }
    startRecycleBinEmptyTask(() => win as unknown as BrowserWindow, vi.fn())
  })
}

it('reports a nested scan error before deletion and preserves the restore record', async () => {
  const dir = path.join(root, 'legacy')
  await fs.mkdir(dir)
  const track = path.join(dir, 'track.wav')
  await fs.writeFile(track, 'audio')
  list.mockReturnValue([{ filePath: track }])
  const read = fs.readdir.bind(fs)
  vi.spyOn(fs, 'readdir')
    .mockImplementationOnce((...args) => read(...args))
    .mockRejectedValueOnce(new Error('denied'))
  expect(await run()).toMatchObject({ success: 0, removedPaths: [], error: 'denied' })
  expect(remove).not.toHaveBeenCalled()
  expect(removeRecords).not.toHaveBeenCalled()
  expect(await fs.readFile(track, 'utf8')).toBe('audio')
})

it('keeps an existing legacy record outside the scanned folder and clears a missing one', async () => {
  const elsewhere = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-legacy-bin-'))
  try {
    const track = path.join(elsewhere, 'legacy.wav')
    const missing = path.join(root, 'missing.wav')
    await fs.writeFile(track, 'audio')
    list.mockReturnValue([{ filePath: track }, { filePath: missing }])
    expect(await run()).toMatchObject({ failed: 0, success: 0, removedPaths: [missing] })
    expect(removeRecords.mock.calls).toEqual([[[missing]]])
  } finally {
    await fs.rm(elsewhere, { recursive: true, force: true })
  }
})

it('reports stale rows even when the recycle bin directory is already gone', async () => {
  const missing = path.join(root, 'gone.mp3')
  list.mockReturnValue([{ filePath: missing }])
  await fs.rmdir(root)
  expect(await run()).toMatchObject({ total: 0, success: 0, failed: 0, removedPaths: [missing] })
  expect(removeRecords).toHaveBeenCalledExactlyOnceWith([missing])
})

it('reports a final scan failure alongside the paths already removed', async () => {
  const track = path.join(root, 'gone.wav')
  await fs.writeFile(track, 'audio')
  list.mockReturnValue([{ filePath: track }])
  scan
    .mockImplementationOnce(scanRecycleBinDirectory)
    .mockRejectedValueOnce(new Error('drive busy'))
  remove.mockImplementationOnce(async () => {
    await fs.unlink(track)
    return [{ filePath: track, success: true }]
  })
  expect(await run()).toEqual({
    total: 1,
    success: 1,
    failed: 0,
    removedPaths: [track],
    error: 'drive busy'
  })
  expect(removeRecords.mock.calls).toEqual([[[track]]])
})
