// Run: pnpm exec vitest run src/main/services/recycleBinEmptyTask.spec.ts
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RECYCLE_BIN_BUSY } from '../../shared/recycleBin'
import { scanRecycleBinDirectory } from './scanRecycleBinDirectory'
import { emptyRecycleBin } from './recycleBinEmptyTask'
import { beginRecycleBinMutation } from './recycleBinMutation'
import { unlinkRecycleBinFile } from './recycleBinFile'
import type { RecycleBinDeleteEntry } from './recycleBinDeleteWorker'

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
  return emptyRecycleBin(vi.fn())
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
    expect(removeRecords.mock.calls).toEqual([[[{ filePath: missing }]]])
  } finally {
    await fs.rm(elsewhere, { recursive: true, force: true })
  }
})

it('reports stale rows even when the recycle bin directory is already gone', async () => {
  const missing = path.join(root, 'gone.mp3')
  list.mockReturnValue([{ filePath: missing }])
  await fs.rmdir(root)
  expect(await run()).toMatchObject({ total: 0, success: 0, failed: 0, removedPaths: [missing] })
  expect(removeRecords).toHaveBeenCalledExactlyOnceWith([{ filePath: missing }])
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
  expect(removeRecords.mock.calls).toEqual([[[{ filePath: track }]]])
})

it('blocks a second mutation until the running clear reports its failure', async () => {
  scan.mockRejectedValueOnce(new Error('drive unavailable'))
  const pending = run()
  expect(() => beginRecycleBinMutation()).toThrow(RECYCLE_BIN_BUSY)
  await expect(run()).rejects.toThrow(RECYCLE_BIN_BUSY)
  await expect(pending).resolves.toMatchObject({ error: 'drive unavailable' })
  const release = beginRecycleBinMutation()
  await expect(run()).rejects.toThrow(RECYCLE_BIN_BUSY)
  release()
  await expect(run()).resolves.toMatchObject({ failed: 0 })
})

it('leaves replacement audio alone when a path changes after the scan', async () => {
  const track = path.join(root, 'track.wav')
  await fs.writeFile(track, 'original')
  list.mockReturnValue([{ filePath: track, deletedAtMs: 10 }])
  remove.mockImplementationOnce(async (_databaseDir: string, [entry]: RecycleBinDeleteEntry[]) => {
    await fs.rename(track, path.join(root, 'original.wav'))
    await fs.writeFile(track, 'replacement')
    await expect(
      unlinkRecycleBinFile(entry.filePath, entry.listRoot, entry.version)
    ).rejects.toThrow('The recycle bin file changed')
    return [{ filePath: track, success: false }]
  })
  await expect(run()).resolves.toMatchObject({ total: 1, failed: 1, removedPaths: [] })
  expect(removeRecords).not.toHaveBeenCalled()
  expect(await fs.readFile(track, 'utf8')).toBe('replacement')
})

it('keeps a path in the UI if another track has already arrived at it', async () => {
  const track = path.join(root, 'track.wav')
  await fs.writeFile(track, 'original')
  const record = { filePath: track, deletedAtMs: 20 }
  list.mockReturnValue([record])
  remove.mockImplementationOnce(async (_databaseDir: string, [entry]: RecycleBinDeleteEntry[]) => {
    await unlinkRecycleBinFile(entry.filePath, entry.listRoot, entry.version)
    await fs.writeFile(track, 'added after delete')
    return [{ filePath: track, success: true }]
  })
  await expect(run()).resolves.toMatchObject({ total: 1, success: 1, removedPaths: [] })
  expect(removeRecords).toHaveBeenCalledExactlyOnceWith([record])
  expect(await fs.readFile(track, 'utf8')).toBe('added after delete')
})
