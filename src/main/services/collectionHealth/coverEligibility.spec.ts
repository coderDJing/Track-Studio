import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { readTrackMetadataForEdit, updateTrackMetadata } from '../metadataEditor'
import { fetchMusicBrainzSuggestion, searchMusicBrainz } from '../musicBrainz'
import { fetchDiscogsSuggestion, getDiscogsTokenStatus, searchDiscogs } from '../discogs'
import { requestBackgroundTaskExecution } from '../backgroundOrchestrator'
import {
  applyCollectionHealthCovers,
  dropCollectionHealthCovers,
  previewCollectionHealthCovers
} from './coverLookup'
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
vi.mock('../playlistViewSnapshotService', () => ({
  invalidatePlaylistViewSnapshotsByPaths: vi.fn()
}))
vi.mock('../globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('../libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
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
vi.mock('../metadataEditor', () => ({
  readTrackMetadataForEdit: vi.fn(),
  updateTrackMetadata: vi.fn()
}))
vi.mock('../acoustId', () => ({
  getAcoustIdKeyStatus: () => ({ hasAppKey: false }),
  hasEffectiveAcoustIdLookup: () => false
}))
vi.mock('../musicBrainz', () => ({
  fetchMusicBrainzSuggestion: vi.fn(),
  searchMusicBrainz: vi.fn()
}))
vi.mock('../discogs', () => ({
  getDiscogsTokenStatus: vi.fn(() => ({ hasToken: false })),
  hasDiscogsSearchTerms: vi.fn(
    (query) =>
      !!(query?.catalogNumber || query?.barcode || query?.artist || query?.album || query?.title)
  ),
  cancelDiscogsRequests: vi.fn(),
  searchDiscogs: vi.fn(),
  fetchDiscogsSuggestion: vi.fn()
}))

const listRoot = path.resolve('test-data', 'Cover Eligibility')
const revision = { size: 100, mtimeMs: 1000, ctimeMs: 1000, dev: 1, ino: 1 }
const cover = { dataUrl: 'data:image/png;base64,YQ==' }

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

const metadata = (song: LibraryTrack) => ({
  filePath: song.absFilePath,
  fileName: song.fileName,
  fileExtension: path.extname(song.fileName),
  title: 'Title',
  editRevision: revision,
  coverCount: 0
})

const songInfo = (song: LibraryTrack) => ({
  ...song,
  bitrate: song.bitrate ?? undefined,
  fileFormat: path.extname(song.fileName),
  cover: null,
  label: undefined,
  container: undefined,
  genre: undefined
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
  vi.mocked(readTrackMetadataForEdit).mockResolvedValue(metadata(mp3))
  vi.mocked(searchMusicBrainz).mockResolvedValue([])
  const scan = await startCollectionHealthScan({ libraryName: 'CuratedLibrary' })
  if (!scan) throw new Error('Expected collection health scan')

  const preview = await previewCollectionHealthCovers({
    requestId: scan.requestId,
    tracks: [wav, mp3]
  })
  expect(preview).toMatchObject({ unmatched: 1, skippedWav: 1, failed: 0 })
  expect(readTrackMetadataForEdit).toHaveBeenCalledExactlyOnceWith(mp3.absFilePath)
  expect(searchMusicBrainz).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ filePath: mp3.absFilePath })
  )

  const write = await applyCollectionHealthCovers({
    requestId: scan.requestId,
    covers: [{ ...wav, coverDataUrl: cover.dataUrl, sourceRevision: revision }]
  })
  expect(write?.failed).toEqual([{ filePath: wav.absFilePath, error: 'WAV_COVER_UNSUPPORTED' }])
  expect(readTrackMetadataForEdit).toHaveBeenCalledTimes(1)
  expect(updateTrackMetadata).not.toHaveBeenCalled()
})

it('binds the lookup to the source file and skips tracks that already have artwork', async () => {
  const song = track('missing.mp3')
  const covered = { ...track('already-covered.mp3'), filePath: 'already-covered.mp3' }
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song, covered])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(song, false), cachedProbe(covered, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadataForEdit)
    .mockResolvedValueOnce(metadata(song))
    .mockResolvedValueOnce({ ...metadata(covered), cover, coverCount: 1 })
  vi.mocked(searchMusicBrainz).mockResolvedValue([
    { recordingId: 'id', title: 'Title', artist: 'Artist', score: 100, matchedFields: [] }
  ])
  vi.mocked(fetchMusicBrainzSuggestion).mockResolvedValue({
    suggestion: { coverDataUrl: cover.dataUrl },
    source: { recordingId: 'id' }
  })
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const preview = await previewCollectionHealthCovers({
    requestId,
    tracks: [song, { ...covered, filePath: covered.absFilePath }]
  })
  expect(preview).toMatchObject({
    proposals: [{ filePath: song.filePath, sourceRevision: revision }],
    misses: [{ filePath: covered.absFilePath, reason: 'covered' }]
  })
  expect(searchMusicBrainz).toHaveBeenCalledTimes(1)
})

it('falls back to Discogs when MusicBrainz has no cover and catalog uniquely matches', async () => {
  const song = track('discogs-cover.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(song, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadataForEdit).mockResolvedValue({
    ...metadata(song),
    catalogNumber: 'WARPCD1',
    album: 'Album'
  })
  vi.mocked(searchMusicBrainz).mockResolvedValue([
    { recordingId: 'mb-id', title: 'Title', artist: 'Artist', score: 100, matchedFields: [] }
  ])
  vi.mocked(fetchMusicBrainzSuggestion).mockResolvedValue({
    suggestion: { coverDataUrl: '' },
    source: { recordingId: 'mb-id' }
  })
  vi.mocked(getDiscogsTokenStatus).mockReturnValue({ hasToken: true })
  vi.mocked(searchDiscogs).mockResolvedValue([
    {
      releaseId: '12345',
      title: 'Album',
      artist: 'Artist',
      score: 98,
      matchedFields: ['catalogNumber']
    }
  ])
  vi.mocked(fetchDiscogsSuggestion).mockResolvedValue({
    suggestion: { coverDataUrl: cover.dataUrl },
    source: { releaseId: '12345' },
    releaseTitle: 'Album',
    attribution: { text: 'Data provided by Discogs', url: 'https://www.discogs.com' }
  })
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const preview = await previewCollectionHealthCovers({ requestId, tracks: [song] })
  expect(preview).toMatchObject({
    proposals: [{ filePath: song.filePath, method: 'search', releaseTitle: 'Album' }],
    unmatched: 0
  })
  expect(searchDiscogs).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      filePath: song.absFilePath,
      catalogNumber: 'WARPCD1'
    })
  )
  expect(fetchDiscogsSuggestion).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ releaseId: '12345' })
  )
})

it('skips Discogs when no token is configured', async () => {
  const song = track('no-token.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(song, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadataForEdit).mockResolvedValue(metadata(song))
  vi.mocked(searchMusicBrainz).mockResolvedValue([])
  vi.mocked(getDiscogsTokenStatus).mockReturnValue({ hasToken: false })
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const preview = await previewCollectionHealthCovers({ requestId, tracks: [song] })
  expect(preview).toMatchObject({ unmatched: 1, failed: 0 })
  expect(searchDiscogs).not.toHaveBeenCalled()
  expect(fetchDiscogsSuggestion).not.toHaveBeenCalled()
})

it('does not use Discogs when multiple catalog matches are ambiguous', async () => {
  const song = track('multi-pressing.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(song, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadataForEdit).mockResolvedValue({
    ...metadata(song),
    catalogNumber: 'XYZ1'
  })
  vi.mocked(searchMusicBrainz).mockResolvedValue([])
  vi.mocked(getDiscogsTokenStatus).mockReturnValue({ hasToken: true })
  vi.mocked(searchDiscogs).mockResolvedValue([
    {
      releaseId: '1',
      title: 'A',
      artist: 'Artist',
      score: 98,
      matchedFields: ['catalogNumber']
    },
    {
      releaseId: '2',
      title: 'B',
      artist: 'Artist',
      score: 98,
      matchedFields: ['catalogNumber']
    }
  ])
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const preview = await previewCollectionHealthCovers({ requestId, tracks: [song] })
  expect(preview).toMatchObject({ unmatched: 1, failed: 0 })
  expect(fetchDiscogsSuggestion).not.toHaveBeenCalled()
})

it('accepts a single confident Discogs artist+album match without catalog number', async () => {
  const song = track('unique-album.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(song, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadataForEdit).mockResolvedValue({
    ...metadata(song),
    artist: 'Basement Jaxx',
    album: 'Rooty',
    title: "Where's Your Head At"
  })
  vi.mocked(searchMusicBrainz).mockResolvedValue([])
  vi.mocked(getDiscogsTokenStatus).mockReturnValue({ hasToken: true })
  vi.mocked(searchDiscogs).mockResolvedValue([
    {
      releaseId: '99',
      title: 'Rooty',
      artist: 'Basement Jaxx',
      score: 85,
      matchedFields: ['artist', 'album']
    }
  ])
  vi.mocked(fetchDiscogsSuggestion).mockResolvedValue({
    suggestion: { coverDataUrl: cover.dataUrl },
    source: { releaseId: '99' },
    releaseTitle: 'Rooty',
    attribution: { text: 'Data provided by Discogs', url: 'https://www.discogs.com' }
  })
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const preview = await previewCollectionHealthCovers({ requestId, tracks: [song] })
  expect(preview?.proposals).toEqual([
    expect.objectContaining({ filePath: song.filePath, releaseTitle: 'Rooty' })
  ])
})

it('still skips WAV before Discogs is consulted', async () => {
  const wav = track('no-cover.wav')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([wav])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(wav, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(getDiscogsTokenStatus).mockReturnValue({ hasToken: true })
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const preview = await previewCollectionHealthCovers({ requestId, tracks: [wav] })
  expect(preview).toMatchObject({ skippedWav: 1, unmatched: 0 })
  expect(readTrackMetadataForEdit).not.toHaveBeenCalled()
  expect(searchDiscogs).not.toHaveBeenCalled()
})

it('reports partial writes and only removes the exact artwork previously written', async () => {
  const song = track('missing.mp3')
  const stale = track('changed.mp3')
  const gone = track('gone.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([song, stale])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(song, false), cachedProbe(stale, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadataForEdit)
    .mockResolvedValueOnce(metadata(song))
    .mockResolvedValueOnce({ ...metadata(stale), editRevision: { ...revision, ino: 2 } })
  vi.mocked(updateTrackMetadata).mockResolvedValueOnce({
    songInfo: songInfo(song),
    detail: { ...metadata(song), cover, coverCount: 1 }
  })
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const progress = vi.fn()
  const response = await applyCollectionHealthCovers(
    {
      requestId,
      covers: [song, stale, gone].map((ref) => ({
        ...ref,
        sourceRevision: revision,
        coverDataUrl: cover.dataUrl
      }))
    },
    progress
  )
  expect(response).toMatchObject({
    applied: [{ filePath: song.filePath }],
    failed: [
      { filePath: stale.filePath, error: 'METADATA_FILE_CHANGED' },
      { filePath: gone.filePath, error: 'REVIEW_CHANGED' }
    ]
  })
  expect(progress.mock.calls).toEqual([
    [0, 3],
    [1, 3],
    [2, 3],
    [3, 3]
  ])
  expect(updateTrackMetadata).toHaveBeenCalledExactlyOnceWith({
    filePath: song.filePath,
    editRevision: revision,
    coverDataUrl: cover.dataUrl
  })
  const tracks = response!.coverUndo!
  const written = { ...metadata(song), cover, coverCount: 1 }
  vi.mocked(readTrackMetadataForEdit)
    .mockResolvedValueOnce({ ...written, cover: { dataUrl: 'data:image/png;base64,Yg==' } })
    .mockResolvedValueOnce({ ...written, coverCount: 2 })
    .mockResolvedValueOnce({ ...written, editRevision: { ...revision, mtimeMs: 2000 } })
  for (let attempt = 0; attempt < 2; attempt += 1) {
    expect((await dropCollectionHealthCovers({ requestId, tracks }))?.failed).toEqual([
      { filePath: song.filePath, error: 'COVER_CHANGED' }
    ])
  }
  expect(updateTrackMetadata).toHaveBeenCalledTimes(1)
  vi.mocked(updateTrackMetadata).mockResolvedValueOnce({
    songInfo: songInfo(song),
    detail: metadata(song)
  })
  expect((await dropCollectionHealthCovers({ requestId, tracks }))?.applied).toMatchObject([
    { filePath: song.filePath }
  ])
  expect(updateTrackMetadata).toHaveBeenLastCalledWith({
    filePath: song.filePath,
    editRevision: { ...revision, mtimeMs: 2000 },
    dropCover: true
  })
})

it('returns the completed write if the scan ends and skips the rest of the batch', async () => {
  const first = track('first.mp3')
  const second = track('second.mp3')
  vi.mocked(enumerateLibraryTracks).mockResolvedValue([first, second])
  vi.mocked(loadProbes).mockReturnValue([cachedProbe(first, false), cachedProbe(second, false)])
  vi.mocked(loadIgnoreRows).mockReturnValue([])
  vi.mocked(readTrackMetadataForEdit).mockResolvedValueOnce(metadata(first))
  vi.mocked(updateTrackMetadata).mockImplementationOnce(async () => {
    stopCollectionHealthScan()
    return { songInfo: songInfo(first), detail: { ...metadata(first), cover, coverCount: 1 } }
  })
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'CuratedLibrary' }))!
  const response = await applyCollectionHealthCovers({
    requestId,
    covers: [first, second].map((ref) => ({
      ...ref,
      sourceRevision: revision,
      coverDataUrl: cover.dataUrl
    }))
  })
  expect(response).toMatchObject({
    snapshot: { requestId },
    coverUndo: [{ filePath: first.filePath }],
    failed: [{ filePath: second.filePath, error: 'REVIEW_CHANGED' }],
    updates: [{ song: { filePath: first.filePath } }]
  })
  expect(updateTrackMetadata).toHaveBeenCalledTimes(1)
})
