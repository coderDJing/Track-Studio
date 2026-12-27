import fs from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { pdbEntry, pdbFixture, pdbPlaylist, pdbTrack, standardPdbFixture } from '../usbPdbFixtures'
import { testUsbGridFiles } from '../usbSyncFixtures'
import { writeUsbAnlzCues } from '../usbAnlzWrite'
import type { CatalogList, CatalogSource } from '../../../../shared/usbCompatibilityCatalog'
import type { ISongInfo } from '../../../../types/globals'
import { createSongBeatGridMapV2FromRekordboxEntries } from '../../../../shared/songBeatGridMapV2'
import { probeHotCueSlots, inspectCatalog, resolveCatalogTracks } from './index'
import { compareLists } from './playlists'
import { comparePerformance } from './resolve'
import { attachPioneerAnlzRuntime } from '../tree'

vi.mock('../tree', () => ({ attachPioneerAnlzRuntime: vi.fn() }))
vi.mock('../../audioTimeBasisOffset', () => ({ resolveAudioTimeBasisOffsetMsForFile: vi.fn() }))

const roots: string[] = []
const signal = new AbortController().signal
const relative = 'PIONEER/USBANLZ/1/ANLZ0000.DAT'
async function write(root: string, relative: string, value: Buffer | string) {
  const file = path.join(root, relative)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, value)
}
async function drive(bytes = standardPdbFixture()): Promise<CatalogSource> {
  const rootPath = await fs.mkdtemp(path.join(os.tmpdir(), 'compat-catalog-'))
  roots.push(rootPath)
  await write(rootPath, 'PIONEER/rekordbox/export.pdb', bytes)
  return { rootPath, libraryType: 'deviceLibrary', usbUuid: 'test' }
}
afterEach(async () => {
  vi.clearAllMocks()
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true })
})

describe('USB compatibility catalogs', () => {
  it('includes unassigned tracks for whole device, scopes folder/playlist without deduplicating repeated plays', async () => {
    const source = await drive(
      standardPdbFixture([pdbEntry(31, 2, 2), pdbEntry(31, 1, 1), pdbEntry(31, 2, 3)])
    )
    const result = await inspectCatalog(source, signal)
    expect(result.tracks).toHaveLength(3)
    const scoped = await inspectCatalog({ ...source, playlistId: 30 }, signal)
    expect(scoped.tracks).toHaveLength(2)
    expect(scoped.playlists).toEqual([
      {
        id: 31,
        libraryType: 'deviceLibrary',
        folders: ['文件夹'],
        name: '子歌单',
        trackIds: ['contents/音乐/一首歌.mp3', 'contents/2.mp3', 'contents/2.mp3']
      }
    ])
    expect(scoped.totals?.deviceLibrary).toEqual({ tracks: 3, playlists: 3 })
    expect(attachPioneerAnlzRuntime).not.toHaveBeenCalled()
    await expect(inspectCatalog({ ...source, playlistId: 99 }, signal)).rejects.toThrow(/找不到/)
  })
  it('a bad path or malformed source does not become a valid empty library', async () => {
    const source = await drive(
      pdbFixture([
        { type: 0, rows: [pdbTrack(1, '/Contents/../bad.mp3')] },
        { type: 7, rows: [pdbPlaylist(1, 'test')] },
        { type: 8, rows: [] }
      ])
    )
    const result = await inspectCatalog(source, signal)
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.libraries).toEqual([])
  })
  it('counts actual A/H slots from EXT, honors DAT-only and refuses malformed sections', async () => {
    const { rootPath } = await drive()
    const [dat, ext] = testUsbGridFiles()
    const cues = [
      { slot: 0, sec: 0 },
      { slot: 7, sec: 1 }
    ]
    await write(rootPath, relative, writeUsbAnlzCues(dat, '.DAT', cues, []))
    expect(await probeHotCueSlots(rootPath, relative, signal)).toEqual([0])
    const extended = writeUsbAnlzCues(ext, '.EXT', cues, [])
    await write(rootPath, relative.replace('.DAT', '.EXT'), extended)
    expect(await probeHotCueSlots(rootPath, relative, signal)).toEqual([0, 7])
    await write(rootPath, relative.replace('.DAT', '.EXT'), extended.subarray(0, 15))
    expect(await probeHotCueSlots(rootPath, relative, signal)).toBeUndefined()
    expect(await probeHotCueSlots(rootPath, '../escape.dat', signal)).toBeUndefined()
  })
  it('honors cancel for scans and Cue probes', async () => {
    const source = await drive()
    const aborted = AbortSignal.abort(new Error('stop'))
    await expect(inspectCatalog(source, aborted)).rejects.toThrow('stop')
    await expect(probeHotCueSlots(source.rootPath, relative, aborted)).rejects.toThrow('stop')
  })
  it('reads analysis only for selected source IDs and refuses out-of-scope or missing audio', async () => {
    const source = { ...(await drive()), playlistId: 10 }
    const catalog = await inspectCatalog(source, signal)
    const song = catalog.tracks[0]
    await expect(resolveCatalogTracks(source, catalog, ['contents/3.mp3'], signal)).rejects.toThrow(
      /不属于/
    )
    await expect(resolveCatalogTracks(source, catalog, [song.id], signal)).rejects.toThrow(/变化/)
    await write(source.rootPath, song.path, 'abc')
    const [dat, ext] = testUsbGridFiles()
    await write(source.rootPath, relative, dat)
    await write(source.rootPath, relative.replace('.DAT', '.EXT'), ext)
    vi.mocked(attachPioneerAnlzRuntime).mockImplementationOnce(async (_, rows) =>
      rows.map((row) => ({ ...row, hotCues: [{ slot: 2, sec: 1 }], timeBasisOffsetMs: 11 }))
    )
    const [resolved] = await resolveCatalogTracks(source, catalog, [song.id], signal)
    expect(attachPioneerAnlzRuntime).toHaveBeenCalledTimes(1)
    expect(resolved).toMatchObject({
      id: song.id,
      comparison: 'single',
      bytes: 3,
      deviceLibrary: { hotCues: [{ slot: 2, sec: 1 }], timeBasisOffsetMs: 11 }
    })
  })
  it('separates missing occurrences from relative-order changes and ambiguous matches', () => {
    const list = (...trackIds: string[]): CatalogList => ({
      trackIds,
      id: 1,
      libraryType: 'deviceLibrary',
      name: 'A',
      folders: []
    })
    expect(compareLists(list('a', 'b', 'c'), list('b', 'c'))).toMatchObject({
      status: 'content',
      missingFromOne: ['a'],
      reordered: []
    })
    expect(compareLists(list('a', 'b'), list('b', 'a'))).toMatchObject({
      status: 'order',
      reordered: ['a', 'b']
    })
    expect(compareLists(list('a', 'a'), list('a'))).toMatchObject({
      status: 'content',
      missingFromOne: ['a']
    })
    expect(compareLists(list('a'), list('a'))).toMatchObject({ status: 'same' })
    expect(compareLists(list('a'), list('a'), true)).toMatchObject({ status: 'uncertain' })
    expect(compareLists(undefined, list('a'))).toMatchObject({
      status: 'missing',
      missingFromDevice: ['a']
    })
  })
  it('does not merge missing grids, changed beats, Memory Loops, or Hot Cue slots', () => {
    const grid = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
      timeMs: 100 + i * 500,
      bpm: 120,
      beatNumber: (i % 4) + 1
    }))
    const song: ISongInfo = {
      filePath: 'x',
      fileName: 'x',
      fileFormat: 'MP3',
      cover: null,
      title: 'Song',
      artist: '',
      album: '',
      genre: '',
      label: '',
      container: 'mp3',
      bitrate: 320,
      duration: '04:00',
      bpm: 120,
      rekordboxGridEntries: grid,
      beatGridMap: createSongBeatGridMapV2FromRekordboxEntries(grid) ?? undefined,
      memoryCues: [{ sec: 1, isLoop: true, loopEndSec: 3, activeLoop: true }],
      hotCues: [{ slot: 5, sec: 4 }]
    }
    expect(comparePerformance(song, structuredClone(song))).toBe('same')
    expect(comparePerformance(song, { ...song, hotCues: undefined })).toBe('unknown')
    expect(comparePerformance(song, { ...song, beatGridMap: undefined })).toBe('unknown')
    expect(comparePerformance({ ...song, bpm: undefined }, { ...song, bpm: undefined })).toBe(
      'unknown'
    )
    expect(comparePerformance(song, { ...song, rekordboxGridEntries: grid.slice(1) })).toBe(
      'different'
    )
    expect(
      comparePerformance(song, { ...song, memoryCues: [{ sec: 1, isLoop: true, loopEndSec: 4 }] })
    ).toBe('different')
    expect(comparePerformance(song, { ...song, hotCues: [{ slot: 6, sec: 4 }] })).toBe('different')
  })
  it('supports encrypted OneLibrary and Device Library without creating transaction files', () => {
    const result = spawnSync(
      require('electron') as string,
      ['--require', 'tsx/cjs', path.join(import.meta.dirname, 'catalog.fixture.ts')],
      {
        cwd: process.cwd(),
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        windowsHide: true,
        encoding: 'utf8',
        timeout: 60000
      }
    )
    expect(result.status, result.error?.message ?? result.stdout + result.stderr).toBe(0)
  }, 65000)
})
