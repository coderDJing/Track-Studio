import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { readTrackMetadata, updateTrackMetadata } from '../metadataEditor'
import { searchMusicBrainz } from '../musicBrainz'
import { requestBackgroundTaskExecution } from '../backgroundOrchestrator'
import { applyCollectionHealthCovers, previewCollectionHealthCovers } from './coverLookup'
import { enumerateLibraryTracks, type LibraryTrack } from './libraryTracks'
import {
  getCollectionHealthSnapshot,
  removeCollectionHealthTracks,
  startCollectionHealthScan,
  stopCollectionHealthScan
} from './scan'
import { loadIgnoreRows, loadProbes, writeProbe } from './store'
import { probeAudioOffMainThread } from './probeWorker'
import { moveFileToRecycleBin } from '../../recycleBinService'

vi.mock('../backgroundOrchestrator', () => ({ requestBackgroundTaskExecution: vi.fn() }))
vi.mock('../libraryMerge/runtime', () => ({}))
vi.mock('../../recycleBinService', () => ({ moveFileToRecycleBin: vi.fn() }))
vi.mock('./duplicateCueReview', () => ({ clearDuplicateCueReviews: vi.fn() }))
vi.mock('./probeWorker', () => ({
  cancelCollectionHealthProbes: vi.fn(),
  probeAudioOffMainThread: vi.fn()
}))
vi.mock('./libraryTracks', () => ({ enumerateLibraryTracks: vi.fn() }))
vi.mock('./store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./store')>()),
  loadDuplicateMutes: () => new Set(),
  loadIgnoreRows: vi.fn(),
  loadProbes: vi.fn(),
  writeProbe: vi.fn(),
  pruneIgnores: vi.fn()
}))
vi.mock('../metadataEditor', () => ({ readTrackMetadata: vi.fn(), updateTrackMetadata: vi.fn() }))
vi.mock('../acoustId', () => ({
  getAcoustIdKeyStatus: () => ({ hasAppKey: false }),
  hasEffectiveAcoustIdLookup: () => false
}))
vi.mock('../musicBrainz', () => ({ searchMusicBrainz: vi.fn() }))

const listRoot = path.resolve('test-data', 'Cover Eligibility')

const track = (fileName: string): LibraryTrack => ({
  listRoot,
  filePath: path.join(listRoot, fileName),
  absFilePath: path.join(listRoot, fileName),
  fileName,
  title: fileName,
  artist: 'Artist',
  album: '',
  duration: '04:00',
  bitrate: 128,
  size: 100,
  mtimeMs: 1000,
  songListName: 'Playlist',
  songListPath: 'Playlist',
  songListUuid: 'playlist'
})

it('keeps a new scan alive when an older dialog closes', async () => {
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([])
  vi.mocked(loadProbes).mockReturnValue([])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  const first = await startCollectionHealthScan({
    libraryName: 'CuratedLibrary',
    clientToken: 'old'
  })
  const second = await startCollectionHealthScan({
    libraryName: 'CuratedLibrary',
    clientToken: 'new'
  })
  expect(first?.clientToken).toBe('old')
  expect(stopCollectionHealthScan(undefined, 'old')).toBe(false)
  expect(getCollectionHealthSnapshot()).toBe(second)
  expect(stopCollectionHealthScan(undefined, 'new')).toBe(true)
  expect(getCollectionHealthSnapshot()).toBeNull()
})

it('retries a legacy failed probe, reports a new failure and leaves it out of the cache', async () => {
  const song = track('could-not-read.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(loadProbes).mockReturnValue([{ ...cachedProbe(song, false), hasCover: null }])
  vi.mocked(probeAudioOffMainThread).mockRejectedValueOnce(new Error('read failed'))
  const initial = await startCollectionHealthScan({ libraryName: 'CuratedLibrary' })
  expect(initial?.checks.duplicates).toMatchObject({ total: 1, done: 0, status: 'working' })
  await vi.mocked(requestBackgroundTaskExecution).mock.calls.at(-1)?.[0].run()
  expect(getCollectionHealthSnapshot()?.checks.duplicates).toMatchObject({
    total: 1,
    done: 1,
    failed: 1
  })
  expect(getCollectionHealthSnapshot()?.checks.noCover).toMatchObject({
    total: 1,
    done: 1,
    failed: 1
  })
  expect(writeProbe).not.toHaveBeenCalled()

  vi.mocked(probeAudioOffMainThread).mockResolvedValueOnce({ hasCover: false, fingerprint: null })
  await startCollectionHealthScan({ libraryName: 'CuratedLibrary' })
  await vi.mocked(requestBackgroundTaskExecution).mock.calls.at(-1)?.[0].run()
  expect(getCollectionHealthSnapshot()?.checks.duplicates.failed).toBe(1)
  expect(getCollectionHealthSnapshot()?.checks.noCover).toMatchObject({ hitCount: 1, failed: 0 })
  expect(writeProbe).not.toHaveBeenCalled()
})

it('discards a late probe for a track that left the scan', async () => {
  const song = track('removed.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(loadProbes).mockReturnValue([])
  let completeProbe!: (value: { hasCover: boolean; fingerprint: null }) => void
  vi.mocked(probeAudioOffMainThread).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        completeProbe = resolve
      })
  )
  vi.mocked(moveFileToRecycleBin).mockResolvedValue({ status: 'moved', srcPath: song.absFilePath })
  const initial = await startCollectionHealthScan({ libraryName: 'CuratedLibrary' })
  const batch = vi.mocked(requestBackgroundTaskExecution).mock.calls.at(-1)?.[0].run()
  await removeCollectionHealthTracks({ requestId: initial!.requestId, tracks: [song] })
  completeProbe({ hasCover: false, fingerprint: null })
  await batch
  expect(getCollectionHealthSnapshot()?.checks.duplicates).toMatchObject({
    total: 0,
    done: 0,
    failed: 0
  })
  expect(writeProbe).not.toHaveBeenCalled()
})

const cachedProbe = ({ listRoot, filePath, size, mtimeMs }: LibraryTrack, hasCover: boolean) => ({
  listRoot,
  filePath,
  size,
  mtimeMs,
  hasCover,
  fingerprint: Buffer.from(filePath).toString('base64')
})

afterEach(() => {
  stopCollectionHealthScan()
  vi.resetAllMocks()
})

it('excludes WAV from cover hits, ignored hits and progress even with existing probe records', async () => {
  const wav = track('cached.wav')
  const ignoredWav = track('ignored.WAV')
  const pendingWav = track('pending.Wav')
  const mp3 = track('remix.wav.mp3')
  const ignoredFlac = track('ignored.flac')
  const coveredFlac = track('covered.flac')
  const tracks = [wav, ignoredWav, pendingWav, mp3, ignoredFlac, coveredFlac]
  vi.mocked(enumerateLibraryTracks).mockResolvedValue(tracks)
  vi.mocked(loadProbes).mockReturnValue([
    cachedProbe(wav, false),
    cachedProbe(ignoredWav, false),
    cachedProbe(mp3, false),
    cachedProbe(ignoredFlac, false),
    cachedProbe(coveredFlac, true)
  ])
  vi.mocked(loadIgnoreRows).mockReturnValue(
    [ignoredWav, ignoredFlac].map(({ listRoot, filePath }) => ({
      list_root: listRoot,
      file_path: filePath,
      check_name: 'noCover'
    }))
  )

  const scan = await startCollectionHealthScan({ libraryName: 'CuratedLibrary' })

  expect(scan?.checks.noCover).toMatchObject({
    status: 'ready',
    total: 3,
    done: 3,
    hitCount: 1,
    ignoredCount: 1,
    trackHits: [{ filePath: mp3.absFilePath }],
    ignoredTracks: [{ filePath: ignoredFlac.absFilePath }]
  })
  expect(scan?.checks.lowBitrate.hitCount).toBe(tracks.length)
  expect(scan?.checks.duplicates).toMatchObject({ status: 'working', total: 6, done: 5 })
})

it('looks up the remaining tracks and skips WAV submitted directly for preview or writing', async () => {
  const wav = track('stale.WAV')
  const mp3 = track('uncatalogued.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([wav, mp3])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(wav, false), cachedProbe(mp3, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadata).mockResolvedValue({
    filePath: mp3.absFilePath,
    fileName: mp3.fileName,
    fileExtension: '.mp3',
    title: 'Title'
  })
  vi.mocked(searchMusicBrainz).mockResolvedValue([])
  const scan = await startCollectionHealthScan({ libraryName: 'CuratedLibrary' })
  if (!scan) throw new Error('Expected collection health scan')

  const preview = await previewCollectionHealthCovers({
    requestId: scan.requestId,
    tracks: [wav, mp3]
  })
  expect(preview).toMatchObject({ unmatched: 1, skippedWav: 1, failed: 0 })
  expect(readTrackMetadata).toHaveBeenCalledExactlyOnceWith(mp3.absFilePath)
  expect(searchMusicBrainz).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ filePath: mp3.absFilePath })
  )

  const write = await applyCollectionHealthCovers({
    requestId: scan.requestId,
    covers: [{ ...wav, coverDataUrl: 'data:image/png;base64,YQ==' }]
  })
  expect(write?.failed).toEqual([{ filePath: wav.absFilePath, error: 'WAV_COVER_UNSUPPORTED' }])
  expect(readTrackMetadata).toHaveBeenCalledTimes(1)
  expect(updateTrackMetadata).not.toHaveBeenCalled()
})
