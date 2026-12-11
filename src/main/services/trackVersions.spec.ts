// Run: pnpm exec vitest run src/main/services/trackVersions.spec.ts
import fs from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import type { BrowserWindow } from 'electron'
import fsExtra from 'fs-extra'
import { parseFile } from 'music-metadata'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { encodeInterleavedPcmToWavBytes } from '../../shared/audioEditPcm'
import type { BpmFixSummary } from '../../shared/bpmFix'
import { TRACK_VERSION_STEM_IDS } from '../../shared/trackVersions'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import { findLibraryNodeByPath, syncLibraryTreeFromDisk } from '../libraryTreeDb'
import store from '../store'
import {
  cancelAudioConversion,
  filterOutFilesWithExistingConvertedCopies,
  isAudioConversionBusy,
  startAudioConversion
} from './audioConversion'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import * as recycleBinService from '../recycleBinService'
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
  root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'frkb-track-versions-'))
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
  vi.restoreAllMocks()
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
  expect(() => listPlaylistImports(filter, 'sets')).toThrow('playlist-import-source-unavailable')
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
      options: { targetFormat: 'flac', strategy, outputDir }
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

const createWav = async (name: string) => {
  const source = path.join(filter, name)
  await fs.writeFile(source, encodeInterleavedPcmToWavBytes(new Float32Array(4096), 44_100, 1))
  return source
}

it('keeps existing targets, reports partial replacement precisely, and saves the replaced original', async () => {
  const firstSource = await createWav('existing.wav')
  const secondSource = await createWav('replace.wav')
  const existing = await createTrack('existing.flac')
  const result = await startAudioConversion(null, {
    files: [firstSource, secondSource],
    options: { targetFormat: 'flac', strategy: 'replace' }
  })

  expect(result).toMatchObject({
    summary: { success: 1, failed: 1, backupCount: 1, cancelledCount: 0 },
    errors: [{ filePath: firstSource, message: 'AUDIO_CONVERSION_TARGET_EXISTS' }],
    convertedPaths: [path.join(filter, 'replace.flac')],
    removedSourcePaths: [secondSource]
  })
  await expect(fs.readFile(existing, 'utf8')).resolves.toBe('existing.flac')
  await expect(fs.stat(firstSource)).resolves.toBeDefined()
  await expect(fs.stat(secondSource)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readdir(recycle)).toEqual(['replace.wav'])
})

it('leaves both files in place when a target appears during conversion', async () => {
  const source = await createWav('collision.wav')
  const destination = path.join(filter, 'collision.flac')
  const copyFile = fsExtra.copyFile.bind(fsExtra)
  vi.spyOn(fsExtra, 'copyFile').mockImplementation(async (from, to, mode) => {
    if (to === destination) await fs.writeFile(destination, 'another application')
    return copyFile(from, to, mode)
  })

  const result = await startAudioConversion(null, {
    files: [source],
    options: { targetFormat: 'flac', strategy: 'replace' }
  })
  expect(result.errors).toMatchObject([{ message: 'AUDIO_CONVERSION_TARGET_EXISTS' }])
  expect(result.convertedPaths).toEqual([])
  await expect(fs.readFile(destination, 'utf8')).resolves.toBe('another application')
  await expect(fs.stat(source)).resolves.toBeDefined()
  expect(await fs.readdir(recycle)).toEqual([])
})

it('rejects a concurrent job on the same source and cancels a replacement during publication', async () => {
  const source = await createWav('cancel.wav')
  const request = {
    files: [source],
    options: { targetFormat: 'flac', strategy: 'replace' }
  } as const
  const payload = { ...request, files: [...request.files] }
  let jobId = ''
  const window = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel: string, update: { id?: string }) => {
        if (channel === 'progressSet' && update.id) jobId = update.id
      }
    }
  } as unknown as BrowserWindow
  const copyFile = fsExtra.copyFile.bind(fsExtra)
  vi.spyOn(fsExtra, 'copyFile').mockImplementation(async (from, to, mode) => {
    await copyFile(from, to, mode)
    if (to === path.join(filter, 'cancel.flac')) {
      expect(isAudioConversionBusy()).toBe(true)
      await expect(startAudioConversion(null, payload)).rejects.toThrow(
        'AUDIO_CONVERSION_SOURCE_BUSY'
      )
      cancelAudioConversion(jobId)
    }
  })
  const result = await startAudioConversion(window, payload)

  expect(jobId).toBeTruthy()
  expect(isAudioConversionBusy()).toBe(false)
  expect(result.summary).toMatchObject({
    success: 0,
    failed: 0,
    cancelled: true,
    cancelledCount: 1
  })
  expect(result.convertedPaths).toEqual([])
  expect(result.removedSourcePaths).toEqual([])
  expect(await fs.readdir(filter)).toEqual(['cancel.wav'])
  expect(await fs.readdir(recycle)).toEqual([])
})

it('keeps converted audio when recycling moved the source but failed to finish bookkeeping', async () => {
  const source = await createWav('backup.wav')
  const backupPath = path.join(recycle, 'backup.wav')
  const output = path.join(filter, 'backup.flac')
  vi.spyOn(recycleBinService, 'moveFileToRecycleBin').mockImplementation(async (srcPath) => {
    await fs.rename(srcPath, backupPath)
    return { status: 'failed', srcPath, error: 'bookkeeping failure' }
  })
  const result = await startAudioConversion(null, {
    files: [source],
    options: { targetFormat: 'flac', strategy: 'replace' }
  })

  expect(result).toMatchObject({
    summary: { success: 0, failed: 1, cancelledCount: 0 },
    removedSourcePaths: [source],
    convertedPaths: [output],
    errors: [{ message: 'AUDIO_CONVERSION_BACKUP_FAILED', retainedOutputPath: output }]
  })
  expect((await parseFile(output)).format.duration).toBeGreaterThan(0)
  expect((await parseFile(backupPath)).format.duration).toBeGreaterThan(0)
})

it('ignores empty files and directories when checking for existing converted copies', async () => {
  const source = await createWav('source.wav')
  const completed = await createWav('done.wav')
  await fs.writeFile(path.join(filter, 'source [flac].flac'), '')
  await fs.mkdir(path.join(filter, 'source [flac] (1).flac'))
  await fs.writeFile(path.join(filter, 'done [flac] (1).flac'), 'existing')
  await expect(
    filterOutFilesWithExistingConvertedCopies([source, completed], 'flac')
  ).resolves.toEqual([source])
  const conversion = await startAudioConversion(null, {
    files: [source],
    options: { targetFormat: 'flac', strategy: 'new_file' }
  })
  expect(conversion.errors).toEqual([])
  expect(conversion.convertedPaths).toEqual([path.join(filter, 'source [flac] (2).flac')])
  await expect(fs.readFile(path.join(filter, 'source [flac].flac'), 'utf8')).resolves.toBe('')
})

it('converts video audio to MP3 and respects the metadata option', async () => {
  const source = path.join(filter, 'video.mp4')
  execFileSync(resolveBundledFfmpegPath(), [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=size=32x32',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440',
    '-t',
    '0.25',
    '-c:v',
    'mpeg4',
    '-c:a',
    'aac',
    '-metadata',
    'title=Source title',
    source
  ])
  const convert = (preserveMetadata: boolean) =>
    startAudioConversion(null, {
      files: [source],
      options: { targetFormat: 'mp3', strategy: 'new_file', preserveMetadata }
    })

  const tagged = await convert(true)
  expect(tagged.summary.success).toBe(1)
  expect((await parseFile(tagged.convertedPaths[0])).common.title).toBe('Source title')
  const untagged = await convert(false)
  expect(untagged.summary.success).toBe(1)
  const { common, format } = await parseFile(untagged.convertedPaths[0])
  expect(common.title).toBeUndefined()
  expect(common.picture).toBeUndefined()
  expect(format.duration).toBeGreaterThan(0)
})

it('keeps an embedded cover when converting tagged audio to MP3', async () => {
  const wav = await createWav('original.wav')
  const cover = path.join(root, 'cover.png')
  const source = path.join(filter, 'tagged.m4a')
  const ffmpeg = (args: string[]) =>
    execFileSync(resolveBundledFfmpegPath(), ['-hide_banner', '-loglevel', 'error', ...args])
  ffmpeg(['-f', 'lavfi', '-i', 'color=size=32x32', '-frames:v', '1', cover])
  ffmpeg([
    '-i',
    wav,
    '-i',
    cover,
    '-map',
    '0:a',
    '-map',
    '1:v',
    '-c:a',
    'aac',
    '-c:v',
    'copy',
    '-disposition:v',
    'attached_pic',
    source
  ])
  const result = await startAudioConversion(null, {
    files: [source],
    options: { targetFormat: 'mp3', strategy: 'new_file', preserveMetadata: true }
  })

  expect(result.summary.success).toBe(1)
  const { common } = await parseFile(result.convertedPaths[0])
  expect(Buffer.from(common.picture?.[0]?.data ?? [])).toEqual(await fs.readFile(cover))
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
