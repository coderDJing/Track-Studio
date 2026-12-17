import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { moveFileToRecycleBin } from '../../recycleBinService'
import { applyDuplicateCueReview } from './duplicateCueReview'
import { enumerateLibraryTracks, type LibraryTrack } from './libraryTracks'
import {
  getCollectionHealthSnapshot,
  removeDuplicateTracks,
  startCollectionHealthScan,
  stopCollectionHealthScan
} from './scan'
import { loadProbes } from './store'

vi.mock('../libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('../playlistViewSnapshotService', () => ({
  invalidatePlaylistViewSnapshotsByPaths: vi.fn()
}))
vi.mock('../globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('../../recycleBinService', () => ({ moveFileToRecycleBin: vi.fn() }))
vi.mock('./duplicateCueReview', () => ({
  clearDuplicateCueReviews: vi.fn(),
  applyDuplicateCueReview: vi.fn()
}))
vi.mock('./duplicateCueStore', () => ({
  readDuplicateCues: () => ({ hotCues: [], memoryCues: [] })
}))
vi.mock('./probeWorker', () => ({ cancelCollectionHealthProbes: vi.fn() }))
vi.mock('./libraryTracks', () => ({ enumerateLibraryTracks: vi.fn() }))
vi.mock('./store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./store')>()),
  loadIgnoreRows: () => [],
  loadDuplicateMutes: () => new Set(),
  loadProbes: vi.fn(),
  pruneIgnores: vi.fn()
}))

const listRoot = path.resolve('test-data', 'duplicates')
const tracks: LibraryTrack[] = ['keeper.mp3', 'copy-one.mp3', 'copy-two.mp3'].map((fileName) => ({
  filePath: fileName,
  absFilePath: path.join(listRoot, fileName),
  listRoot,
  fileName,
  title: fileName,
  artist: '',
  album: '',
  duration: '03:05',
  bitrate: 320,
  size: 100,
  mtimeMs: 1000,
  songListName: 'List',
  songListPath: 'List',
  songListUuid: 'list'
}))
const [keeper, first, second] = tracks
const fingerprint = Buffer.from([1, 0, 0, 1, 0]).toString('base64')

async function start() {
  vi.mocked(enumerateLibraryTracks).mockResolvedValue(tracks)
  vi.mocked(loadProbes).mockReturnValue(
    tracks.map((track) => ({ ...track, fingerprint, hasCover: false }))
  )
  const snapshot = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  return {
    requestId: snapshot.requestId,
    groupId: snapshot.checks.duplicates.duplicateGroups[0].groupId,
    keepFilePath: keeper.absFilePath,
    token: 'review',
    choices: {},
    discard: false
  }
}

afterEach(() => {
  stopCollectionHealthScan()
  vi.resetAllMocks()
})

it('keeps a partial outcome from the original scan after the session ends', async () => {
  const params = await start()
  const verify = vi.fn<Awaited<ReturnType<typeof applyDuplicateCueReview>>>()
  vi.mocked(applyDuplicateCueReview).mockResolvedValueOnce(verify)
  vi.mocked(moveFileToRecycleBin).mockImplementationOnce(async (filePath) => {
    stopCollectionHealthScan()
    return { status: 'moved', srcPath: filePath }
  })
  const result = await removeDuplicateTracks(params)
  const [firstAttempt] = vi.mocked(moveFileToRecycleBin).mock.calls
  expect(firstAttempt[1]?.verifySource).toBeTypeOf('function')
  expect(result).toMatchObject({
    snapshot: { requestId: params.requestId },
    failed: [{ filePath: expect.any(String), error: 'expired-scan' }]
  })
  expect(result?.failed[0].filePath).not.toBe(firstAttempt[0])
  expect(moveFileToRecycleBin).toHaveBeenCalledTimes(1)
  expect(getCollectionHealthSnapshot()).toBeNull()
})

it('reports a bookkeeping failure and excludes the file already moved on retry', async () => {
  const params = await start()
  vi.mocked(applyDuplicateCueReview).mockResolvedValueOnce(vi.fn())
  vi.mocked(moveFileToRecycleBin).mockImplementation(async (filePath) => ({
    status: 'failed',
    srcPath: filePath,
    ...(filePath === first.absFilePath ? { destPath: path.join(listRoot, 'recycled.mp3') } : {}),
    error: 'test failure'
  }))
  const result = await removeDuplicateTracks(params)
  expect(result?.failed.map(({ filePath }) => filePath)).toEqual(
    expect.arrayContaining([first.absFilePath, second.absFilePath])
  )
  const group = result?.snapshot.checks.duplicates.duplicateGroups[0]
  expect(group?.tracks.map(({ filePath }) => filePath)).toEqual(
    expect.arrayContaining([keeper.absFilePath, second.absFilePath])
  )
  expect(group?.tracks).toHaveLength(2)
})
