// Run: pnpm exec vitest run src/main/services/trackVersions.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { encodeInterleavedPcmToWavBytes } from '../../shared/audioEditPcm'
import type { BpmFixSummary } from '../../shared/bpmFix'
import { TRACK_VERSION_STEM_IDS } from '../../shared/trackVersions'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import { findLibraryNodeByPath, syncLibraryTreeFromDisk } from '../libraryTreeDb'
import store from '../store'
import { startAudioConversion } from './audioConversion'
import { publishBpmFixOutput, readBpmFixSourceIdentity } from './bpmFixFiles'
import {
  chooseBpmFixDestination,
  commitBpmFixPlaylist,
  type BpmFixPlaylist
} from './bpmFixPlaylist'
import { exportLibraryStems } from './libraryStemExport'
import { listPlaylistAudioFilesWithStat } from './playlistScanPrepare'
import { listPlaylistImports } from './playlistImportBatches'
import { stampPlaylistSongsAddedAt } from './playlistAddedAt'
import { listTrackVersions, recordTrackVersion, remapTrackVersionFile } from './trackVersions'

vi.mock('electron', () => ({
  app: { isPackaged: false, isReady: () => false, getPath: () => os.tmpdir() },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../cloudSyncScheduler', () => ({ scheduleCuratedLibrarySyncIfUnderCurated: () => {} }))
vi.mock('./globalSongSearch', () => ({ markGlobalSongSearchDirty: () => {} }))
vi.mock('./playlistViewSnapshotService', () => ({
  beginPlaylistViewSnapshotMutationByPaths: vi.fn(),
  invalidatePlaylistViewSnapshotsByPaths: vi.fn()
}))

const originalDatabaseDir = store.databaseDir
let root: string
let filter: string
let curated: string
let recycle: string

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-track-versions-'))
  filter = path.join(root, 'library', 'FilterLibrary', 'Inbox')
  curated = path.join(root, 'library', 'CuratedLibrary', 'Sets')
  recycle = path.join(root, 'library', 'RecycleBin')
  await Promise.all([filter, curated, recycle].map((dir) => fs.mkdir(dir, { recursive: true })))
  store.databaseDir = root
  const db = initLibraryDb(root)
  if (!db) throw new Error('Cannot open temporary library')
  db.exec(`
    INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type) VALUES
    ('root', NULL, 'library', 'root'),
    ('filter', 'root', 'FilterLibrary', 'library'),
    ('curated', 'root', 'CuratedLibrary', 'library'),
    ('inbox', 'filter', 'Inbox', 'songList'),
    ('sets', 'curated', 'Sets', 'songList');
  `)
})

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = originalDatabaseDir
  await fs.rm(root, { recursive: true, force: true })
})

const createTrack = async (name: string) => {
  const filePath = path.join(filter, name)
  await fs.writeFile(filePath, name)
  return filePath
}

const bpmFixSummary: BpmFixSummary = {
  sourceBpm: 119,
  targetBpm: 120,
  gridOffsetSec: 0,
  confidence: 1,
  durationInSec: 1,
  durationOutSec: 1,
  noticeableSegments: 0,
  peakGain: 1,
  verification: {
    passed: true,
    detectedBpm: 120,
    bpmError: 0,
    gridRmsMs: 0,
    offGridBeats: 0
  }
}

const publishBpmRepair = async (
  sourcePath: string,
  options: { overwrite?: boolean; format?: 'original' | 'wav' } = {}
) => {
  const { overwrite = false, format = 'original' } = options
  const playlist: BpmFixPlaylist = { root: filter, uuid: 'inbox', kind: 'physical' }
  const source = await readBpmFixSourceIdentity(sourcePath)
  const destination = await chooseBpmFixDestination(playlist, source.realPath, overwrite, format)
  const stagedAudio = path.join(root, 'bpm-repair-staged.wav')
  await fs.writeFile(stagedAudio, 'repaired audio')
  return await publishBpmFixOutput({
    source,
    stagedAudio,
    destination,
    overwrite,
    commit: (output) =>
      commitBpmFixPlaylist(playlist, source.realPath, output, overwrite, bpmFixSummary, {
        from: [0, 44100],
        to: [0, 44100],
        sampleRate: 44100,
        downbeatBeatOffset: 0
      })
  })
}

it('retains import history across reopening the library, renaming and moving imported tracks', async () => {
  const a = await createTrack('a.wav')
  const b = await createTrack('b.wav')
  await stampPlaylistSongsAddedAt({ listRoot: filter, filePaths: [a, b, a], importStartedAt: 100 })
  const renamed = path.join(filter, 'renamed.wav')
  const moved = path.join(curated, 'b.wav')
  await fs.rename(a, renamed)
  remapTrackVersionFile(a, renamed)
  await fs.rename(b, moved)
  remapTrackVersionFile(b, moved)
  closeLibraryDb()
  expect(listPlaylistImports(filter, 'inbox')).toEqual([
    { id: expect.any(String), startedAt: 100, imported: 2, filePaths: [renamed] }
  ])
  expect(listPlaylistImports(filter, 'sets')).toEqual([])
})

it('finds the source and sibling edits and preserves identity across an in-app move', async () => {
  const [original, first, second] = await Promise.all([
    createTrack('original.wav'),
    createTrack('edit 1.wav'),
    createTrack('edit 2.wav')
  ])
  expect(await listTrackVersions(original)).toEqual([])
  recordTrackVersion(original, first)
  recordTrackVersion(original, second)
  const versions = await listTrackVersions(original)
  expect(versions.map(({ filePath }) => filePath)).toEqual([first, second])
  const moved = path.join(curated, 'renamed edit.wav')
  await fs.rename(first, moved)
  remapTrackVersionFile(first, moved)
  expect(await listTrackVersions(moved)).toMatchObject([
    { filePath: original, isSource: true },
    { filePath: second, isSource: false }
  ])
  expect(await listTrackVersions(original)).toContainEqual(
    expect.objectContaining({
      id: versions[0].id,
      filePath: moved,
      songListUuid: 'sets',
      libraryName: 'CuratedLibrary'
    })
  )
})

it('hides recycled and missing files and never gives a new edit a deleted file’s identity', async () => {
  const [original, first, second] = await Promise.all([
    createTrack('original.wav'),
    createTrack('edit 1.wav'),
    createTrack('edit 2.wav')
  ])
  recordTrackVersion(original, first)
  recordTrackVersion(original, second)
  const recycled = path.join(recycle, path.basename(original))
  await fs.rename(original, recycled)
  remapTrackVersionFile(original, recycled)
  expect(await listTrackVersions(first)).toMatchObject([{ filePath: second }])
  await fs.rename(recycled, original)
  remapTrackVersionFile(recycled, original)
  expect(await listTrackVersions(first)).toMatchObject([
    { filePath: original, isSource: true },
    { filePath: second }
  ])
  await fs.unlink(second)
  const entries = await listTrackVersions(original)
  expect(entries).toMatchObject([{ filePath: first }])
  const unrelated = await createTrack('unrelated.wav')
  await createTrack(path.basename(second))
  recordTrackVersion(unrelated, second)
  expect(await listTrackVersions(second)).toMatchObject([{ filePath: unrelated, isSource: true }])
  expect(await listTrackVersions(original)).toEqual(entries)
})

it('links an actual converted copy and keeps its source relationship after replacement', async () => {
  const source = path.join(filter, 'source.wav')
  const sampleRate = 44_100
  const wav = encodeInterleavedPcmToWavBytes(new Float32Array(4096), sampleRate, 1)
  await fs.writeFile(source, wav)
  const edited = await createTrack('edit.wav')
  recordTrackVersion(source, edited)
  const convert = (strategy: 'new_file' | 'replace', outputDir?: string) =>
    startAudioConversion(null, {
      files: [source],
      options: { src: '.wav', targetFormat: 'flac', strategy, outputDir }
    })

  await convert('new_file', path.join(root, 'Export'))
  await expect(fs.stat(path.join(root, 'Export', 'source [flac].flac'))).resolves.toHaveProperty(
    'size',
    expect.any(Number)
  )
  expect(await listTrackVersions(source)).toMatchObject([{ filePath: edited, kind: 'edit' }])

  await convert('new_file', curated)
  const copy = path.join(curated, 'source [flac].flac')
  expect(await listTrackVersions(copy)).toMatchObject([
    { filePath: source, kind: 'conversion', isSource: true },
    { filePath: edited, kind: 'edit', isSource: false }
  ])
  expect(await listTrackVersions(source)).toContainEqual(
    expect.objectContaining({
      filePath: copy,
      kind: 'conversion',
      isSource: false,
      libraryName: 'CuratedLibrary'
    })
  )

  await convert('replace')
  const replacement = path.join(filter, 'source.flac')
  expect(await listTrackVersions(copy)).toMatchObject([
    { filePath: replacement, kind: 'conversion', isSource: true },
    { filePath: edited, kind: 'edit', isSource: false }
  ])
  await expect(fs.stat(path.join(recycle, 'source.wav'))).resolves.toBeDefined()
})

it('preserves earlier edit relationships when the version kind is added to an existing library', async () => {
  const [source, edited] = await Promise.all([createTrack('source.wav'), createTrack('edit.wav')])
  recordTrackVersion(source, edited)
  initLibraryDb(root)?.exec('ALTER TABLE track_versions DROP COLUMN kind')
  closeLibraryDb()

  expect(await listTrackVersions(source)).toMatchObject([
    { filePath: edited, isSource: false, kind: 'edit' }
  ])
})

it('preserves edit and conversion relationships when adding BPM repair to an existing library', async () => {
  const [source, edited, converted, repaired] = await Promise.all([
    createTrack('source.wav'),
    createTrack('edit.wav'),
    createTrack('converted.flac'),
    createTrack('repaired.wav')
  ])
  recordTrackVersion(source, edited)
  recordTrackVersion(source, converted, 'conversion')
  initLibraryDb(root)?.exec(`
    ALTER TABLE track_versions RENAME TO track_versions_before;
    CREATE TABLE track_versions (
      source_id TEXT NOT NULL REFERENCES track_version_files(id) ON DELETE CASCADE,
      version_id TEXT PRIMARY KEY REFERENCES track_version_files(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'edit' CHECK (kind IN ('edit', 'conversion')),
      CHECK (source_id <> version_id)
    );
    INSERT INTO track_versions SELECT * FROM track_versions_before;
    DROP TABLE track_versions_before;
  `)
  closeLibraryDb()

  recordTrackVersion(source, repaired, 'bpm-fix')
  expect(await listTrackVersions(source)).toMatchObject([
    { filePath: converted, kind: 'conversion' },
    { filePath: edited, kind: 'edit' },
    { filePath: repaired, kind: 'bpm-fix' }
  ])
})

it('links a BPM repair published in its source playlist and preserves the link on overwrite', async () => {
  const source = await createTrack('source.flac')
  const { outputPath: copy } = await publishBpmRepair(source)
  expect(path.basename(copy)).toBe('source_BPM_fixed.flac')
  expect(await fs.readFile(source, 'utf8')).toBe('source.flac')
  expect(await listTrackVersions(source)).toMatchObject([
    { filePath: copy, songListUuid: 'inbox', isSource: false, kind: 'bpm-fix' }
  ])
  expect(await listTrackVersions(copy)).toMatchObject([
    { filePath: source, songListUuid: 'inbox', isSource: true, kind: 'bpm-fix' }
  ])

  const { outputPath: updated } = await publishBpmRepair(copy, { overwrite: true, format: 'wav' })
  expect(path.extname(updated)).toBe('.wav')
  expect(await listTrackVersions(source)).toMatchObject([{ filePath: updated, kind: 'bpm-fix' }])
  expect(await listTrackVersions(updated)).toMatchObject([{ filePath: source, isSource: true }])
})

it('rolls back the published BPM repair and its song cache if the version link cannot be saved', async () => {
  const source = await createTrack('source.wav')
  const db = initLibraryDb(root)!
  db.exec(`
    CREATE TRIGGER reject_bpm_version BEFORE INSERT ON track_versions
    BEGIN SELECT RAISE(ABORT, 'could not save version'); END;
  `)

  await expect(publishBpmRepair(source)).rejects.toThrow('could not save version')
  expect(await fs.readdir(filter)).toEqual(['source.wav'])
  expect(db.prepare('SELECT * FROM song_cache').all()).toEqual([])
  expect(db.prepare('SELECT * FROM track_version_files').all()).toEqual([])
})

const createStems = () =>
  Promise.all(
    TRACK_VERSION_STEM_IDS.map(async (id) => {
      const filePath = path.join(root, `cached_${id}.wav`)
      await fs.writeFile(filePath, id)
      return { id, filePath }
    })
  )

it('links all exported stems and keeps the target song list after a disk reconcile', async () => {
  const sourceFilePath = await createTrack('source.wav')
  const stems = await createStems()
  const exported = await exportLibraryStems({
    sourceFilePath,
    sourceName: 'source',
    destinationRoot: curated,
    stems,
    separateFolder: true
  })
  await syncLibraryTreeFromDisk(root, { audioExtensions: ['.wav'] })
  expect(findLibraryNodeByPath(path.relative(root, curated), root)).toMatchObject({
    nodeType: 'songList',
    uuid: 'sets'
  })
  const scan = await listPlaylistAudioFilesWithStat(curated, ['.wav'])
  expect(scan.files.map(({ file }) => file).sort()).toEqual([...exported].sort())
  const versions = await listTrackVersions(sourceFilePath)
  for (const [index, filePath] of exported.entries()) {
    expect(path.dirname(filePath)).toBe(curated)
    await expect(fs.readFile(filePath, 'utf8')).resolves.toBe(stems[index].id)
    expect(versions).toContainEqual(
      expect.objectContaining({ filePath, kind: `stem-${stems[index].id}`, songListUuid: 'sets' })
    )
    expect((await listTrackVersions(filePath))[0]).toMatchObject({
      filePath: sourceFilePath,
      kind: `stem-${stems[index].id}`,
      isSource: true
    })
  }
  expect(versions).toHaveLength(4)
})

it('keeps ordinary external exports and never overwrites an existing stem on a name collision', async () => {
  const sourceFilePath = await createTrack('source.wav')
  const [vocal] = await createStems()
  const existing = path.join(filter, 'source_vocal.wav')
  await fs.writeFile(existing, 'existing')
  const options = { sourceFilePath, sourceName: 'source', stems: [vocal], separateFolder: false }

  const [external] = await exportLibraryStems({
    ...options,
    destinationRoot: root,
    separateFolder: true
  })
  expect(path.dirname(external)).toBe(path.join(root, 'source_stems'))
  await expect(fs.readFile(external, 'utf8')).resolves.toBe('vocal')
  expect(await listTrackVersions(sourceFilePath)).toEqual([])

  const [first, second] = await Promise.all([
    exportLibraryStems({ ...options, destinationRoot: filter }),
    exportLibraryStems({ ...options, destinationRoot: filter })
  ])
  expect([...first, ...second].sort()).toEqual([
    path.join(filter, 'source_vocal (2).wav'),
    path.join(filter, 'source_vocal (3).wav')
  ])
  await expect(fs.readFile(existing, 'utf8')).resolves.toBe('existing')
  expect((await listTrackVersions(sourceFilePath)).map(({ kind }) => kind)).toEqual([
    'stem-vocal',
    'stem-vocal'
  ])
})

it('rolls back a full Stem export when any version in the batch cannot be registered', async () => {
  const sourceFilePath = await createTrack('source.wav')
  const stems = await createStems()
  initLibraryDb(root)?.exec(`
    CREATE TRIGGER reject_bass_version BEFORE INSERT ON track_versions
    WHEN NEW.kind = 'stem-bass'
    BEGIN SELECT RAISE(ABORT, 'could not save version'); END;
  `)
  await expect(
    exportLibraryStems({
      sourceFilePath,
      sourceName: 'source',
      destinationRoot: curated,
      stems,
      separateFolder: true
    })
  ).rejects.toThrow('could not save version')

  expect(await fs.readdir(curated)).toEqual([])
  expect(await listTrackVersions(sourceFilePath)).toEqual([])
  expect(initLibraryDb(root)?.prepare('SELECT * FROM track_version_files').all()).toEqual([])
})
