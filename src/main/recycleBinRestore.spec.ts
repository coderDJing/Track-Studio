import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RecycleBinRecord } from './recycleBinDb'
import type { LibraryNodeRow } from './libraryTreeDb'

const state = vi.hoisted(() => ({
  store: { databaseDir: '' },
  db: {},
  rows: [] as LibraryNodeRow[],
  records: new Map<string, RecycleBinRecord>(),
  wait: vi.fn(),
  transfer: vi.fn(),
  updateSet: vi.fn(),
  moveQueue: vi.fn()
}))
vi.mock('./store', () => ({ default: state.store }))
vi.mock('./libraryDb', () => ({ getLibraryDb: () => state.db }))
vi.mock('./utils', () => ({ getCoreFsDirName: (name: string) => name }))
vi.mock('./libraryTreeDb', () => ({
  findSongListRootByPath: vi.fn(),
  loadLibraryNodes: () => state.rows,
  findLibraryNodeByPath: () => state.rows.find((row) => row.uuid === 'original')
}))
vi.mock('./libraryTreeDbHelpers', () => ({
  readUuidMarker: (file: string) =>
    fs.readFile(path.join(file, '.frkb.uuid'), 'utf8').catch(() => null)
}))
vi.mock('./log', () => ({ log: { error: vi.fn() } }))
vi.mock('./recycleBinDb', () => ({
  listRecycleBinRecords: () => [...state.records.values()],
  getRecycleBinRecord: (file: string) => state.records.get(file) ?? null,
  upsertRecycleBinRecord: (record: RecycleBinRecord) => state.records.set(record.filePath, record),
  deleteRecycleBinRecord: (file: string, time: number) => {
    return state.records.get(file)?.deletedAtMs === time && state.records.delete(file)
  }
}))
vi.mock('./services/cacheMaintenance', () => ({
  findSongListRoot: vi.fn(),
  transferTrackCaches: state.transfer,
  transferTrackCoreCache: vi.fn(),
  clearTrackCache: vi.fn(),
  purgeCoverCacheForTrack: vi.fn()
}))
vi.mock('./services/playlistAddedAt', () => ({ stampPlaylistSongsAddedAt: vi.fn() }))
vi.mock('./curatedLibrarySync/identityDb', () => ({
  findCuratedSyncFileByAbsPath: vi.fn(),
  notifyCuratedFilePathChanged: vi.fn()
}))
vi.mock('./libraryTreeWatcher', () => ({ notifyLibraryFsChanged: vi.fn() }))
vi.mock('./services/keyAnalysisQueue', () => ({ invalidateKeyAnalysisCache: vi.fn() }))
vi.mock('./services/collectionHealth/store', () => ({ removeIgnoresForAbsolutePaths: vi.fn() }))
vi.mock('./mixtapeDb', () => ({
  listMixtapeItemsByFilePath: () => [],
  replaceMixtapeFilePath: () => ({ updated: 0 })
}))
vi.mock('./mixtapeStemDb', () => ({ replaceMixtapeStemAssetFilePath: vi.fn() }))
vi.mock('./setListDb', () => ({ updateSetItemFilePathReferences: state.updateSet }))
vi.mock('./services/trackVersions', () => ({ remapTrackVersionFile: vi.fn() }))
vi.mock('./services/playbackForegroundActivity', () => ({
  runPlaybackAwareBackgroundFileIo: state.moveQueue
}))
vi.mock('./services/recycleBinCacheTransferQueue', () => ({
  enqueueRecycleBinCacheTransfer: vi.fn(),
  waitForRecycleBinCacheTransfers: state.wait
}))

import { moveFileToRecycleBin, restoreRecycleBinFile } from './recycleBinService'
let dbRoot: string
const relativeFile = 'RecycleBin/Track.wav'
let recycleFile: string
let originalDir: string
let alternateDir: string

beforeEach(async () => {
  dbRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-restore-test-'))
  state.store.databaseDir = dbRoot
  state.records.clear()
  state.wait.mockReset()
  state.transfer.mockReset()
  state.updateSet.mockReset()
  state.moveQueue.mockReset().mockImplementation(async (_label, _params, task) => task())
  state.rows = [
    { uuid: 'root', parentUuid: null, dirName: 'library', nodeType: 'root', order: 0 },
    { uuid: 'filter', parentUuid: 'root', dirName: 'FilterLibrary', nodeType: 'library', order: 1 },
    {
      uuid: 'curated',
      parentUuid: 'root',
      dirName: 'CuratedLibrary',
      nodeType: 'library',
      order: 2
    },
    { uuid: 'original', parentUuid: 'filter', dirName: 'Original', nodeType: 'songList', order: 0 },
    {
      uuid: 'alternate',
      parentUuid: 'curated',
      dirName: 'Alternate',
      nodeType: 'songList',
      order: 0
    }
  ]
  const libraryRoot = path.join(dbRoot, 'library')
  recycleFile = path.join(libraryRoot, relativeFile)
  originalDir = path.join(libraryRoot, 'FilterLibrary', 'Original')
  alternateDir = path.join(libraryRoot, 'CuratedLibrary', 'Alternate')
  await Promise.all(
    [originalDir, alternateDir, path.dirname(recycleFile)].map((dir) =>
      fs.mkdir(dir, { recursive: true })
    )
  )
  await fs.writeFile(path.join(originalDir, '.frkb.uuid'), 'original')
  await fs.writeFile(path.join(alternateDir, '.frkb.uuid'), 'alternate')
})
afterEach(() => fs.rm(dbRoot, { recursive: true, force: true }))

async function addRecord(originalPlaylistUuid: string | null = 'original') {
  await fs.writeFile(recycleFile, 'recycled audio')
  state.records.set(relativeFile, {
    filePath: relativeFile,
    deletedAtMs: 42,
    originalPlaylistUuid,
    originalPlaylistPath: 'FilterLibrary/Original',
    originalFileName: 'Track.wav'
  })
}

it('records the original UUID and restores to its current name without overwriting a namesake', async () => {
  const originalFile = path.join(originalDir, 'Track.wav')
  await fs.writeFile(originalFile, 'recycled audio')
  const binned = await moveFileToRecycleBin(originalFile, {
    originalPlaylistPath: 'FilterLibrary/Original'
  })
  expect(binned.status, binned.error).toBe('moved')
  expect(state.records.get(relativeFile)?.originalPlaylistUuid).toBe('original')
  const renamedDir = path.join(path.dirname(originalDir), 'Renamed')
  await fs.rename(originalDir, renamedDir)
  state.rows.find((node) => node.uuid === 'original')!.dirName = 'Renamed'
  await fs.writeFile(path.join(renamedDir, 'Track.wav'), 'existing audio')
  const restored = await restoreRecycleBinFile(recycleFile)
  expect(restored).toMatchObject({
    status: 'restored',
    playlistPath: 'FilterLibrary/Renamed',
    renamed: true
  })
  expect(await fs.readFile(path.join(renamedDir, 'Track.wav'), 'utf8')).toBe('existing audio')
  expect(await fs.readFile(restored.destPath!, 'utf8')).toBe('recycled audio')
})

it('keeps the record when the original is gone even if its name was reused, and restores when another playlist is chosen', async () => {
  await addRecord()
  state.rows.find((node) => node.uuid === 'original')!.uuid = 'replacement'
  await fs.writeFile(path.join(originalDir, '.frkb.uuid'), 'replacement')
  expect(await restoreRecycleBinFile(recycleFile)).toMatchObject({ status: 'missing_playlist' })
  expect(state.records.has(relativeFile)).toBe(true)
  const restored = await restoreRecycleBinFile(recycleFile, { targetPlaylistUuid: 'alternate' })
  expect(restored).toMatchObject({ status: 'restored', playlistPath: 'CuratedLibrary/Alternate' })
  expect(await fs.readFile(path.join(alternateDir, 'Track.wav'), 'utf8')).toBe('recycled audio')
})

it('keeps the file and new record when the recycle bin changes while waiting', async () => {
  await addRecord()
  state.wait.mockImplementationOnce(async () => {
    state.records.set(relativeFile, { ...state.records.get(relativeFile)!, deletedAtMs: 84 })
  })
  expect(await restoreRecycleBinFile(recycleFile)).toMatchObject({
    status: 'failed',
    error: 'RECYCLE_BIN_RESTORE_RECORD_CHANGED'
  })
  expect(await fs.readFile(recycleFile, 'utf8')).toBe('recycled audio')
  expect(state.records.get(relativeFile)?.deletedAtMs).toBe(84)
})

it('reports a cache update failure after restoring a legacy record and still updates the SET path', async () => {
  await addRecord(null)
  state.transfer.mockRejectedValueOnce(new Error('cache unavailable'))
  const result = await restoreRecycleBinFile(recycleFile)
  expect(result).toMatchObject({ status: 'restored', libraryUpdateFailed: true })
  expect(await fs.readFile(result.destPath!, 'utf8')).toBe('recycled audio')
  expect(state.updateSet).toHaveBeenCalledWith(recycleFile, result.destPath)
  expect(state.records.has(relativeFile)).toBe(false)
})

it('does not write into a replaced playlist directory when the restore queue resumes', async () => {
  await addRecord()
  state.moveQueue.mockImplementationOnce(async (_label, _parameters, task) => {
    await fs.rename(originalDir, originalDir + '.previous')
    await fs.mkdir(originalDir)
    await fs.writeFile(path.join(originalDir, '.frkb.uuid'), 'original')
    return task()
  })
  expect(await restoreRecycleBinFile(recycleFile)).toMatchObject({
    status: 'failed',
    error: 'RECYCLE_BIN_RESTORE_PLAYLIST_CHANGED'
  })
  expect(await fs.readFile(recycleFile, 'utf8')).toBe('recycled audio')
  expect(await fs.readdir(originalDir)).toEqual(['.frkb.uuid'])
  expect(state.records.has(relativeFile)).toBe(true)
})
