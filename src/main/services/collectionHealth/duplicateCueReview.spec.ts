// Run alongside cueTimeline.spec.ts with pnpm exec vitest run.
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  applyDuplicateCueReview,
  clearDuplicateCueReviews,
  previewDuplicateCues,
  readCueAudition,
  translateCueTimeBasis
} from './duplicateCueReview'
import { decodeCueTimeline } from './cueTimeline'
import { readDuplicateCues } from './duplicateCueStore'
import type { LibraryTrack } from './libraryTracks'
import { mainFilePathKey } from '../../filePathComparison'

const mockAudition = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ duration: 1 })))
vi.mock('./cueAudition', () => ({ decodeCueAudition: mockAudition }))
let db: DatabaseSync
let dir: string
let tracks: LibraryTrack[]
vi.mock('../../libraryDb', () => ({
  getLibraryDb: () => ({
    prepare: (s: string) => db.prepare(s),
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN')
      try {
        fn()
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  })
}))
vi.mock('../../libraryCacheDb/playlistViewSnapshot', () => ({
  markPlaylistViewSnapshotContentStale: vi.fn()
}))
vi.mock('./cueTimeline', () => ({
  decodeCueTimeline: vi.fn(async () => Buffer.alloc(2)),
  alignedCueTimelines: () => true
}))
vi.mock('../audioTimeBasisOffset', () => ({ resolveBundledFfprobePath: () => process.execPath }))
vi.mock('../audioTimeBasisOffsetProbe', () => ({
  probeAudioTimeBasisOffsetMs: async () => ({ offsetMs: 0 })
}))

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'frkb-merge-test-'))
  db = new DatabaseSync(':memory:')
  db.function('frkb_file_path_key', (v) => mainFilePathKey(String(v)))
  db.exec(
    'CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE song_cache(list_root TEXT,file_path TEXT,info_json TEXT); CREATE TABLE mixtape_items(file_path TEXT,info_json TEXT)'
  )
  tracks = []
  for (const name of ['keeper', 'copy']) {
    const file = path.join(dir, name)
    await writeFile(file, name)
    const s = await stat(file)
    tracks.push({
      filePath: name,
      absFilePath: file,
      fileName: name,
      listRoot: dir,
      title: name,
      artist: '',
      album: '',
      duration: '',
      bitrate: null,
      size: s.size,
      mtimeMs: s.mtimeMs,
      songListName: '',
      songListPath: '',
      songListUuid: ''
    })
    db.prepare('INSERT INTO song_cache VALUES(?,?,?)').run(
      dir,
      name,
      JSON.stringify({
        title: name,
        ...(name === 'copy' ? { hotCues: [{ slot: 2, sec: 5 }], memoryCues: [{ sec: 8 }] } : {})
      })
    )
  }
  db.prepare('INSERT INTO mixtape_items VALUES(?,?)').run(tracks[0].absFilePath, '{"volume":0.7}')
})
afterEach(async () => {
  clearDuplicateCueReviews()
  vi.clearAllMocks()
  db.close()
  await rm(dir, { recursive: true, force: true })
})

function delayOnce<T>() {
  let release!: (value: T) => void
  const pending = new Promise<T>((resolve) => {
    release = resolve
  })
  return { pending, release }
}

it('rejects an obsolete preview after a newer preview finishes or the scan closes', async () => {
  const delayed = delayOnce<Awaited<ReturnType<typeof decodeCueTimeline>>>()
  vi.mocked(decodeCueTimeline).mockReturnValueOnce(delayed.pending)
  const older = previewDuplicateCues('g', tracks)
  const rejected = expect(older).rejects.toThrow('stale-cue-preview')
  await vi.waitFor(() => expect(decodeCueTimeline).toHaveBeenCalledTimes(1))
  const newer = await previewDuplicateCues('g', tracks)
  delayed.release(Buffer.alloc(2))
  await rejected
  await expect(
    applyDuplicateCueReview('g', newer.token, tracks, {}, false, () => true)
  ).resolves.toBeTypeOf('function')

  const next = delayOnce<Awaited<ReturnType<typeof decodeCueTimeline>>>()
  const calls = vi.mocked(decodeCueTimeline).mock.calls.length
  // Restore a missing cue so this preview actually decodes the timeline again.
  db.prepare("UPDATE song_cache SET info_json='{}' WHERE file_path='keeper'").run()
  db.prepare("UPDATE mixtape_items SET info_json='{}'").run()
  vi.mocked(decodeCueTimeline).mockReturnValueOnce(next.pending)
  const closing = previewDuplicateCues('g', tracks)
  const closed = expect(closing).rejects.toThrow('stale-cue-preview')
  await vi.waitFor(() => expect(decodeCueTimeline).toHaveBeenCalledTimes(calls + 1))
  clearDuplicateCueReviews()
  next.release(Buffer.alloc(2))
  await closed
})

it('rejects keeper audition if the copy cues changed while decoding', async () => {
  const review = await previewDuplicateCues('g', tracks)
  const pending = delayOnce<{ duration: number }>()
  mockAudition.mockReturnValueOnce(pending.pending)
  const result = readCueAudition({
    groupId: 'g',
    token: review.token,
    onKeeper: true,
    point: { member: 1, kind: 'hotCues', index: 0 }
  })
  const rejected = expect(result).rejects.toThrow('stale-cue-preview')
  await vi.waitFor(() => expect(mockAudition).toHaveBeenCalledTimes(1))
  db.prepare("UPDATE song_cache SET info_json='{}' WHERE file_path='copy'").run()
  pending.release({ duration: 1 })
  await rejected
})

it('copies both cue types, verifies them and preserves unrelated song and mixtape fields', async () => {
  const p = await previewDuplicateCues('g', tracks)
  const verify = await applyDuplicateCueReview('g', p.token, tracks, {}, false, () => true)
  await verify(tracks[1])
  expect(readDuplicateCues(tracks[0])).toEqual(readDuplicateCues(tracks[1]))
  expect(
    db.prepare("SELECT json_extract(info_json,'$.volume') v FROM mixtape_items").get()?.v
  ).toBe(0.7)
  expect(
    db
      .prepare(
        "SELECT json_extract(info_json,'$.title') v FROM song_cache WHERE file_path='keeper'"
      )
      .get()?.v
  ).toBe('keeper')
  await expect(
    applyDuplicateCueReview('g', p.token, tracks, {}, false, () => true)
  ).rejects.toThrow()
})

it('keeps both files when the preview changed or a write cannot be verified', async () => {
  let p = await previewDuplicateCues('g', tracks)
  db.prepare("UPDATE song_cache SET info_json='{}' WHERE file_path='copy'").run()
  await expect(
    applyDuplicateCueReview('g', p.token, tracks, {}, false, () => true)
  ).rejects.toThrow('stale')
  db.prepare("UPDATE song_cache SET info_json=? WHERE file_path='copy'").run(
    JSON.stringify({ hotCues: [{ slot: 0, sec: 2 }] })
  )
  db.exec(
    "CREATE TRIGGER fail_merge BEFORE UPDATE ON mixtape_items BEGIN SELECT RAISE(ABORT,'failed'); END"
  )
  p = await previewDuplicateCues('g', tracks)
  await expect(
    applyDuplicateCueReview('g', p.token, tracks, {}, false, () => true)
  ).rejects.toThrow()
  expect(readDuplicateCues(tracks[0])?.hotCues).toEqual([])
})

it('rolls back if a projection silently keeps stale cues', async () => {
  db.exec(
    'CREATE TRIGGER ignore_mix BEFORE UPDATE ON mixtape_items BEGIN SELECT RAISE(IGNORE); END'
  )
  const p = await previewDuplicateCues('g', tracks)
  await expect(
    applyDuplicateCueReview('g', p.token, tracks, {}, false, () => true)
  ).rejects.toThrow('cue-readback-failed')
  expect(readDuplicateCues(tracks[0])?.hotCues).toEqual([])
})

it('requires explicit discard on unreadable cues and detects a later file change', async () => {
  db.prepare("UPDATE song_cache SET info_json='{' WHERE file_path='copy'").run()
  let p = await previewDuplicateCues('g', tracks)
  expect(p.members[1].cues).toBeNull()
  await expect(
    applyDuplicateCueReview('g', p.token, tracks, {}, false, () => true)
  ).rejects.toThrow('unresolved')
  p = await previewDuplicateCues('g', tracks)
  const verify = await applyDuplicateCueReview('g', p.token, tracks, {}, true, () => true)
  await writeFile(tracks[1].absFilePath, 'changed')
  await expect(verify(tracks[1])).rejects.toThrow()
})

it('preserves decoded cue and loop positions across different deck time origins', () => {
  const translated = translateCueTimeBasis(
    {
      hotCues: [{ sec: 1, slot: 0, isLoop: true, loopEndSec: 3 }],
      memoryCues: [{ sec: 2, source: 'rekordbox' }]
    },
    0.025,
    0
  )
  expect(translated.hotCues[0]).toMatchObject({ sec: 0.975, loopEndSec: 2.975 })
  expect(translated.memoryCues[0].sec).toBe(2)
})

it('auditions the selected copy or its keeper counterpart only within the active review', async () => {
  const preview = await previewDuplicateCues('listen', tracks)
  const request = {
    groupId: 'listen',
    token: preview.token,
    point: { member: 1, kind: 'hotCues' as const, index: 0 },
    onKeeper: false
  }
  await readCueAudition(request)
  expect(mockAudition).toHaveBeenLastCalledWith(tracks[1].absFilePath, 5, undefined)
  await readCueAudition({ ...request, onKeeper: true })
  expect(mockAudition).toHaveBeenLastCalledWith(tracks[0].absFilePath, 5, undefined)
  await expect(readCueAudition({ ...request, token: 'expired' })).rejects.toThrow()
  await expect(
    readCueAudition({ ...request, point: { ...request.point, index: 8 } })
  ).rejects.toThrow()
  await writeFile(tracks[1].absFilePath, 'different')
  await expect(readCueAudition(request)).rejects.toThrow()
})
