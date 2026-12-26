// pnpm exec vitest run src/main/services/collectionHealth/qualityScan.spec.ts
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  buildAudioQualityDetectionResult,
  normalizeAudioQualityMeta,
  type AudioQualityDetectionResult
} from '../../../shared/audioQualityDetection'
import {
  compactQualitySnapshot,
  mergeQualitySnapshot,
  type CollectionHealthSnapshot
} from '../../../shared/collectionHealth'
import { getLibraryDb, closeLibraryDb } from '../../libraryDb'
import store from '../../store'
import { detectQuality, setAudioQualityUpdateSender } from '../audioQualityDetection/cache'
import { measureQualityOffThread } from '../audioQualityDetection/worker'
import { enumerateLibraryTracks, type LibraryTrack } from './libraryTracks'
import { recommendDuplicateKeep } from '../../../shared/collectionHealthRank'
import {
  controlCollectionHealthQuality,
  getCollectionHealthSnapshot,
  setCollectionHealthIgnore,
  startCollectionHealthScan,
  stopCollectionHealthScan
} from './scan'

vi.mock('../audioQualityDetection/worker', () => ({ measureQualityOffThread: vi.fn() }))
vi.mock('../backgroundOrchestrator', () => ({ requestBackgroundTaskExecution: vi.fn() }))
vi.mock('../playlistViewSnapshotService', () => ({
  invalidatePlaylistViewSnapshotsByPaths: vi.fn()
}))
vi.mock('../globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('../libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../../recycleBinService', () => ({ moveFileToRecycleBin: vi.fn() }))
vi.mock('./duplicateCueReview', () => ({ clearDuplicateCueReviews: vi.fn() }))
vi.mock('./albumCompletenessScan', () => ({ enrichAlbumCompleteness: vi.fn(async () => {}) }))
vi.mock('./libraryTracks', () => ({ enumerateLibraryTracks: vi.fn() }))

const previousRoot = store.databaseDir
let root: string
let files: LibraryTrack[]
const worker = vi.mocked(measureQualityOffThread)
const result = (filePath: string): AudioQualityDetectionResult => {
  const output = buildAudioQualityDetectionResult({
    filePath,
    meta: normalizeAudioQualityMeta({ filePath, bitsPerSample: 16, sampleRate: 44100 }),
    samples: Float32Array.from({ length: 8192 }, (_, i) => Math.sin(i))
  })
  const fail = filePath.endsWith('a.flac')
  output.checks[0] = fail
    ? { kind: 'fakeLossless', verdict: 'fail', messageCode: 'losslessLikelyTranscode' }
    : { kind: 'fakeLossless', verdict: 'pass', messageCode: 'losslessLooksOk' }
  output.overall = fail ? 'suspicious' : 'looksOk'
  return output
}
const waitUntilIdle = async () => {
  await vi.waitFor(() => expect(getCollectionHealthSnapshot()?.checks.quality.status).toBe('ready'))
  return getCollectionHealthSnapshot()!.checks.quality
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'frkb-quality-scan-'))
  const listRoot = path.join(root, 'library')
  await mkdir(listRoot)
  store.databaseDir = root
  expect(getLibraryDb()).not.toBeNull()
  worker.mockReset().mockImplementation(async (file) => result(file))
  files = await Promise.all(
    ['a.flac', 'b.flac'].map(async (fileName) => {
      const filePath = path.join(listRoot, fileName)
      await writeFile(filePath, fileName)
      const { size, mtimeMs } = await stat(filePath)
      return {
        size,
        mtimeMs,
        fileName,
        listRoot,
        filePath,
        absFilePath: filePath,
        artist: '',
        title: fileName,
        album: '',
        duration: '03:45',
        bitrate: 320,
        songListName: 'Test',
        songListPath: 'Test',
        songListUuid: '1'
      }
    })
  )
  vi.mocked(enumerateLibraryTracks).mockResolvedValue(files)
})

afterEach(async () => {
  setAudioQualityUpdateSender(undefined)
  stopCollectionHealthScan()
  closeLibraryDb()
  store.databaseDir = previousRoot
  await rm(root, { recursive: true, force: true })
})

it.each(['FilterLibrary', 'CuratedLibrary', 'SetLibrary'] as const)(
  'requires opt-in, validates the selection and shares finished measurements in %s',
  async (libraryName) => {
    const { requestId } = (await startCollectionHealthScan({ libraryName }))!
    expect(worker).not.toHaveBeenCalled()
    const request = { requestId, action: 'start' } as const
    expect(controlCollectionHealthQuality({ ...request, requestId: requestId + 1 })).toBeNull()
    expect(
      controlCollectionHealthQuality({
        ...request,
        tracks: [files[0], { ...files[1], filePath: 'other' }]
      })
    ).toBeNull()
    expect(worker).not.toHaveBeenCalled()
    const selected = controlCollectionHealthQuality({ ...request, tracks: [files[0], files[0]] })
    expect(selected?.checks.quality.qualityProgress).toEqual({ done: 0, total: 1 })
    expect(await waitUntilIdle()).toMatchObject({ done: 1, total: 2, hitCount: 1, failed: 0 })
    const cached = await detectQuality(files[0].absFilePath)
    expect(cached.overall).toBe('suspicious')
    expect(cached.spectrum).toHaveLength(result(files[0].absFilePath).spectrum.length)
    expect(worker).toHaveBeenCalledTimes(1)
    const all = controlCollectionHealthQuality(request)
    expect(all?.checks.quality.qualityProgress?.total).toBe(1)
    const summary = await waitUntilIdle()
    expect(summary.trackHits).toHaveLength(2)
    expect(summary.trackHits[0].quality).not.toHaveProperty('spectrum')
    expect(summary).toMatchObject({ done: 2, total: 2, hitCount: 1, failed: 0 })
    const ignored = setCollectionHealthIgnore({
      ...files[0],
      requestId,
      check: 'quality',
      ignored: true
    })
    expect(ignored?.checks.quality).toMatchObject({ done: 2, hitCount: 0, ignoredCount: 1 })
    stopCollectionHealthScan()
    closeLibraryDb()
    const again = await startCollectionHealthScan({ libraryName })
    expect(again?.checks.quality).toMatchObject({ done: 2, hitCount: 0, ignoredCount: 1 })
    expect(worker).toHaveBeenCalledTimes(2)
  }
)

it('updates duplicate recommendations as results arrive and reuses them after reopening', async () => {
  const insert = getLibraryDb()!.prepare(
    `INSERT INTO collection_health_probes
     (list_root, file_path, size, mtime_ms, has_cover, fingerprint, updated_at_ms)
     VALUES (?, ?, ?, ?, 1, ?, ?)`
  )
  // 96 synthetic Chromaprint items differing only in the last position.
  const prefix = 'AQAAY' + 'IEwEIURCANRG'.repeat(7) + 'IEwEIURCANR'
  for (const [i, file] of files.entries()) {
    file.duplicateCues = { hotCues: [], memoryCues: [] }
    insert.run(
      file.listRoot,
      file.filePath,
      file.size,
      file.mtimeMs,
      prefix + (i ? 'CA==' : 'BA=='),
      Date.now()
    )
  }
  const start = () => startCollectionHealthScan({ libraryName: 'FilterLibrary' })
  const initial = (await start())!
  const { requestId } = initial
  expect(initial.checks.duplicates.duplicateGroups[0]).toMatchObject({
    confidence: 'likely',
    fingerprintVariant: true
  })
  const recommendation = (snapshot: CollectionHealthSnapshot) =>
    recommendDuplicateKeep(snapshot.checks.duplicates.duplicateGroups[0].tracks)
  expect(recommendation(initial).reason).toBe('specs')
  controlCollectionHealthQuality({ requestId, action: 'start', tracks: [files[0]] })
  await waitUntilIdle()
  const partial = getCollectionHealthSnapshot()!
  expect(recommendation(partial)).toEqual({ reason: 'partial', index: null })
  controlCollectionHealthQuality({ requestId, action: 'start' })
  await waitUntilIdle()
  const complete = getCollectionHealthSnapshot()!
  expect(recommendation(complete)).toEqual({ reason: 'lossless', index: 1 })
  expect(recommendation(partial).reason).toBe('partial')
  expect(recommendation(initial).reason).toBe('specs')
  expect(recommendation((await start())!)).toEqual(recommendation(complete))
  expect(worker).toHaveBeenCalledTimes(2)
})

it('discards cache entries when disk identity or analysis version changes', async () => {
  await detectQuality(files[0].filePath)
  await writeFile(files[0].filePath, 'changed')
  const first = await startCollectionHealthScan({ libraryName: 'FilterLibrary' })
  expect(first?.checks.quality.done).toBe(0)
  await detectQuality(files[0].filePath)
  expect(worker).toHaveBeenCalledTimes(2)
  getLibraryDb()!.exec('UPDATE audio_quality_cache SET version=0')
  const second = await startCollectionHealthScan({ libraryName: 'FilterLibrary' })
  expect(second?.checks.quality.done).toBe(0)
  await detectQuality(files[0].filePath)
  expect(worker).toHaveBeenCalledTimes(3)
})

it('forces a new measurement, preserves the old one on cancel but not after a failed recheck', async () => {
  const updates = vi.fn()
  setAudioQualityUpdateSender(updates)
  const file = files[0].filePath
  await detectQuality(file)
  expect(updates).toHaveBeenCalledWith(getLibraryDb(), {
    filePath: file,
    quality: expect.objectContaining({ overall: 'suspicious' })
  })
  const controller = new AbortController()
  worker.mockImplementationOnce(async () => {
    controller.abort()
    throw Error('cancelled')
  })
  await expect(detectQuality(file, { force: true, signal: controller.signal })).rejects.toThrow(
    'cancelled'
  )
  expect((await detectQuality(file)).overall).toBe('suspicious')
  expect(worker).toHaveBeenCalledTimes(2)
  expect(updates).toHaveBeenCalledTimes(1)
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'SetLibrary' }))!
  worker.mockRejectedValueOnce(Error('decoder unavailable'))
  controlCollectionHealthQuality({ requestId, action: 'recheck', tracks: [files[0]] })
  expect(await waitUntilIdle()).toMatchObject({ done: 1, hitCount: 0, failed: 1 })
  expect(updates).toHaveBeenLastCalledWith(getLibraryDb(), { filePath: file, quality: null })
  const reopened = await startCollectionHealthScan({ libraryName: 'SetLibrary' })
  expect(reopened?.checks.quality.done).toBe(0)
  expect(worker).toHaveBeenCalledTimes(3)
})

it('does not reopen the database or write through to another library when a measurement finishes late', async () => {
  worker.mockImplementationOnce(async (file) => {
    closeLibraryDb()
    return result(file)
  })
  await detectQuality(files[0].filePath)
  expect(getLibraryDb()!.prepare('SELECT * FROM audio_quality_cache').all()).toHaveLength(0)
})

it('will not store a file changed during decoding and retries only unsuccessful files', async () => {
  const { requestId } = (await startCollectionHealthScan({ libraryName: 'FilterLibrary' }))!
  worker.mockImplementationOnce(async (file) => {
    await writeFile(file, 'changed during decode')
    return result(file)
  })
  controlCollectionHealthQuality({ requestId, action: 'start' })
  const checked = await waitUntilIdle()
  expect(checked).toMatchObject({ done: 2, failed: 1, hitCount: 0 })
  expect(checked.trackHits[0].qualityFailed).toBe(true)
  expect(getLibraryDb()!.prepare('SELECT * FROM audio_quality_cache').all()).toHaveLength(1)
  controlCollectionHealthQuality({ requestId, action: 'start' })
  expect(await waitUntilIdle()).toMatchObject({ done: 2, failed: 0, hitCount: 1 })
  expect(worker).toHaveBeenCalledTimes(3)
})

it.each(['cancel', 'stop'])(
  'discards a late worker result after %s and never starts the next file',
  async (action) => {
    const { requestId } = (await startCollectionHealthScan({ libraryName: 'SetLibrary' }))!
    let release!: () => void
    let pending!: AbortSignal
    worker.mockImplementationOnce(
      (file, signal) =>
        new Promise((resolve) => {
          pending = signal!
          release = () => resolve(result(file))
        })
    )
    controlCollectionHealthQuality({ requestId, action: 'start' })
    await vi.waitFor(() => expect(worker).toHaveBeenCalledTimes(1))
    if (action === 'cancel') controlCollectionHealthQuality({ requestId, action: 'cancel' })
    else stopCollectionHealthScan(requestId)
    expect(pending.aborted).toBe(true)
    release()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(worker).toHaveBeenCalledTimes(1)
    expect(getLibraryDb()!.prepare('SELECT * FROM audio_quality_cache').all()).toHaveLength(0)
    if (action === 'stop') expect(getCollectionHealthSnapshot()).toBeNull()
    else
      expect(getCollectionHealthSnapshot()?.checks.quality).toMatchObject({
        status: 'ready',
        done: 0
      })
  }
)

it('reconstructs compact progress events without mutating past revisions', async () => {
  const snapshot = (await startCollectionHealthScan({ libraryName: 'SetLibrary' }))!
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...files[0],
    bitrate: files[0].bitrate ?? undefined,
    kind: 'track' as const,
    title: String(i)
  }))
  const withRows = (items: typeof rows, revision: number): CollectionHealthSnapshot => ({
    ...snapshot,
    revision,
    checks: {
      ...snapshot.checks,
      quality: { ...snapshot.checks.quality, trackHits: items, status: 'working' }
    }
  })
  const first = withRows(rows, 1)
  const next = withRows([...rows, { ...rows[0], title: 'new' }], 2)
  const update = compactQualitySnapshot(first, next)
  expect(update.checks.quality.trackHits).toHaveLength(1)
  expect(mergeQualitySnapshot(first, update)).toEqual(next)
  expect(first.checks.quality.trackHits).toHaveLength(100)
  expect(() => mergeQualitySnapshot(null, update)).toThrow()
  const editedRows = next.checks.quality.trackHits.map((row, i) =>
    i === 0 ? { ...rows[0], title: 'change' } : row
  )
  const edited = {
    ...next,
    revision: 3,
    checks: { ...next.checks, quality: { ...next.checks.quality, trackHits: editedRows } }
  }
  expect(mergeQualitySnapshot(next, compactQualitySnapshot(next, edited))).toEqual(edited)
  expect(mergeQualitySnapshot(edited, compactQualitySnapshot(edited, snapshot))).toEqual(snapshot)
})
