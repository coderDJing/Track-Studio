import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRekordboxSetXml } from '../../shared/mixtapeRekordboxSetExport'
import { buildM3u8SetPlaylist } from '../../shared/mixtapeSeratoCrateExport'
import { buildTraktorSetNml } from '../../shared/mixtapeTraktorSetExport'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import { insertLibraryNode } from '../libraryTreeDb'
import { listMixtapeItems } from '../mixtapeDb'
import store from '../store'
import {
  decodePlaylistBuffer,
  importExternalPlaylistAsMixtapeProject,
  inspectExternalPlaylistFile,
  normalizeExternalMusicalKey,
  parseExternalPlaylistText
} from './mixtapeExternalPlaylistImport'

vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../libraryTreeWatcher', () => ({
  beginLibraryTreeWatcherBulkOperation: () => () => {}
}))
vi.mock('./sharedSongGrid', () => ({
  loadSharedSongGridDefinitions: vi.fn(async () => new Map())
}))

const previousRoot = store.databaseDir
let root = ''

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-ext-playlist-'))
  await fs.mkdir(path.join(root, 'library', 'MixtapeLibrary'), { recursive: true })
  store.databaseDir = root
  const db = initLibraryDb(root)
  if (!db) throw new Error('database unavailable')

  insertLibraryNode({
    uuid: 'root-node',
    parentUuid: null,
    dirName: 'library',
    nodeType: 'root'
  })
  insertLibraryNode({
    uuid: 'mixtape-lib',
    parentUuid: 'root-node',
    dirName: 'MixtapeLibrary',
    nodeType: 'library'
  })
})

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousRoot
  if (root) {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {})
  }
})

describe('mixtapeExternalPlaylistImport', () => {
  it('round-trips M3U8, Rekordbox XML, and Traktor NML playlists with beatgrids and cues into new Studio projects', async () => {
    const songA = path.join(root, 'Track One.mp3')
    const songB = path.join(root, 'Track Two.flac')
    const missingSong = path.join(root, 'Missing.wav')
    await fs.writeFile(songA, Buffer.from('FAKE-MP3-A'))
    await fs.writeFile(songB, Buffer.from('FAKE-FLAC-B'))

    // 1. M3U8 playlist with relative & missing paths
    const m3uText = [
      buildM3u8SetPlaylist({
        playlistName: 'Sunset Rooftop',
        tracks: [
          {
            id: '1',
            title: 'Dawn',
            artist: 'DJ Sol',
            filePath: 'Track One.mp3',
            durationSec: 210,
            bpm: 124
          },
          {
            id: '2',
            title: 'Gone',
            artist: 'Ghost',
            filePath: missingSong,
            durationSec: 180,
            bpm: 125
          },
          {
            id: '3',
            title: 'Dusk',
            artist: 'DJ Luna',
            filePath: songB,
            durationSec: 245,
            bpm: 126
          }
        ]
      }),
      'https://stream.example.com/live.mp3'
    ].join('\n')
    const m3uPath = path.join(root, 'sunset.m3u8')
    await fs.writeFile(m3uPath, m3uText, 'utf8')

    const m3uImported = await importExternalPlaylistAsMixtapeProject({
      playlistFilePath: m3uPath
    })
    expect(m3uImported.format).toBe('m3u')
    expect(m3uImported.playlistName).toBe('Sunset Rooftop')
    expect(m3uImported.trackCount).toBe(2)
    expect(m3uImported.skippedCount).toBe(2)
    const m3uRows = listMixtapeItems(m3uImported.playlistId)
    expect(m3uRows).toHaveLength(2)
    expect(JSON.parse(m3uRows[0].infoJson!)).toMatchObject({
      title: 'Dawn',
      artist: 'DJ Sol',
      duration: '03:30'
    })

    // 2. Rekordbox DJ_PLAYLISTS XML with BPM, firstBeat, and Hot Cues
    const rkbXml = buildRekordboxSetXml({
      playlistName: 'Warehouse Peak',
      cueMode: 'expert',
      tracks: [
        {
          id: 'a',
          title: 'Strobe Light',
          artist: 'Klang',
          filePath: songB,
          durationSec: 320,
          bpm: 132,
          firstBeatSec: 0.125,
          key: '8A',
          hotCues: [{ slot: 0, sec: 32, label: 'Drop', color: '#ff3366' }]
        },
        {
          id: 'b',
          title: 'Afterglow',
          artist: 'Pulse',
          filePath: songA,
          durationSec: 280,
          bpm: 134,
          firstBeatSec: 0.05,
          key: '9A'
        }
      ]
    })
    const rkbPath = path.join(root, 'warehouse.xml')
    await fs.writeFile(rkbPath, rkbXml, 'utf8')

    const rkbImported = await importExternalPlaylistAsMixtapeProject({
      playlistFilePath: rkbPath
    })
    expect(rkbImported.format).toBe('rekordbox-xml')
    expect(rkbImported.playlistName).toBe('Warehouse Peak')
    expect(rkbImported.trackCount).toBe(2)
    const rkbRows = listMixtapeItems(rkbImported.playlistId)
    expect(rkbRows[0].filePath).toBe(songB)
    expect(rkbRows[1].filePath).toBe(songA)
    const firstRkbInfo = JSON.parse(rkbRows[0].infoJson!)
    expect(firstRkbInfo).toMatchObject({
      title: 'Strobe Light',
      artist: 'Klang',
      bpm: 132,
      originalBpm: 132,
      firstBeatMs: 125,
      key: '8A'
    })
    expect(firstRkbInfo.studioSourceGrid?.beatGridMap?.source).toBe('rekordbox')
    expect(firstRkbInfo.hotCues?.[0]).toMatchObject({ slot: 0, sec: 32, label: 'Drop' })

    // 3. Traktor NML playlist with CUE_V2 AutoGrid & Hotcue
    const nmlText = buildTraktorSetNml({
      playlistName: 'Berlin Basement',
      cueMode: 'expert',
      tracks: [
        {
          id: 't1',
          title: 'Subterranean',
          artist: 'Modulator',
          filePath: songA,
          durationSec: 300,
          bpm: 128.5,
          firstBeatSec: 0.25,
          key: '5A',
          hotCues: [{ slot: 1, sec: 64, label: 'Main Groove' }]
        }
      ]
    })
    const parsedNml = parseExternalPlaylistText(nmlText, path.join(root, 'berlin.nml'))
    expect(parsedNml.format).toBe('traktor-nml')
    expect(parsedNml.playlistName).toBe('Berlin Basement')
    expect(parsedNml.tracks).toHaveLength(1)
    expect(parsedNml.tracks[0]).toMatchObject({
      filePath: songA,
      title: 'Subterranean',
      artist: 'Modulator',
      bpm: 128.5,
      firstBeatMs: 250,
      key: '5A',
      beatGridSource: 'traktor'
    })
    expect(
      parsedNml.tracks[0].hotCues?.some((c) => c.slot === 1 && c.label === 'Main Groove')
    ).toBe(true)

    const nmlPath = path.join(root, 'berlin.nml')
    await fs.writeFile(nmlPath, nmlText, 'utf8')
    const nmlImported = await importExternalPlaylistAsMixtapeProject({
      playlistFilePath: nmlPath
    })
    expect(nmlImported.format).toBe('traktor-nml')
    expect(nmlImported.playlistName).toBe('Berlin Basement')
    expect(nmlImported.trackCount).toBe(1)

    const duplicateM3u = await importExternalPlaylistAsMixtapeProject({
      playlistFilePath: m3uPath
    })
    expect(duplicateM3u.playlistName).toBe('Sunset Rooftop (2)')
  })

  it('rejects playlists that contain no existing local audio files', async () => {
    const emptyM3uPath = path.join(root, 'broken.m3u8')
    await fs.writeFile(
      emptyM3uPath,
      '#EXTM3U\nhttps://example.com/live.mp3\nMissingFile.mp3\n',
      'utf8'
    )
    await expect(
      importExternalPlaylistAsMixtapeProject({ playlistFilePath: emptyM3uPath })
    ).rejects.toThrow('MIXTAPE_EXTERNAL_PLAYLIST_NO_VALID_TRACKS')
  })

  it('supports UTF-16 BOM playlists, OpenKey / Traktor numeric keys, dynamic Rekordbox grids, and multi-playlist selection', async () => {
    expect(normalizeExternalMusicalKey('1d')).toBe('8B')
    expect(normalizeExternalMusicalKey('12m')).toBe('7A')
    expect(normalizeExternalMusicalKey('', 21)).toBe('8A')
    expect(normalizeExternalMusicalKey('', 0)).toBe('8B')

    const utf16LeBody = Buffer.from('#EXTM3U\n#PLAYLIST:UTF16 Set\nTrack One.mp3\n', 'utf16le')
    const utf16LeWithBom = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16LeBody])
    expect(decodePlaylistBuffer(utf16LeWithBom)).toContain('#PLAYLIST:UTF16 Set')

    const songA = path.join(root, 'DynA.mp3')
    const songB = path.join(root, 'DynB.flac')
    await fs.writeFile(songA, Buffer.from('FAKE-A'))
    await fs.writeFile(songB, Buffer.from('FAKE-B'))

    const multiXml = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <COLLECTION Entries="2">
    <TRACK TrackID="10" Name="Live Tempo" Artist="Band" TotalTime="240" AverageBpm="122.00" Tonality="Am" Location="file://localhost/${songA.replace(/\\/g, '/')}">
      <TEMPO Inizio="0.100" Bpm="120.00" Metro="4/4" Battito="1" />
      <TEMPO Inizio="60.500" Bpm="128.00" Metro="4/4" Battito="1" />
    </TRACK>
    <TRACK TrackID="20" Name="Closer" Artist="Duo" TotalTime="200" AverageBpm="128.00" Tonality="6d" Location="file://localhost/${songB.replace(/\\/g, '/')}">
      <TEMPO Inizio="0.000" Bpm="128.00" Metro="4/4" Battito="1" />
    </TRACK>
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="1">
      <NODE Type="0" Name="Club Sets" Count="2">
        <NODE Name="Warmup" Type="1" KeyType="0" Entries="1">
          <TRACK Key="20" />
        </NODE>
        <NODE Name="Headliner" Type="1" KeyType="0" Entries="2">
          <TRACK Key="10" />
          <TRACK Key="20" />
        </NODE>
      </NODE>
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>`
    const xmlPath = path.join(root, 'collection.xml')
    await fs.writeFile(xmlPath, multiXml, 'utf8')

    const inspected = await inspectExternalPlaylistFile(xmlPath)
    expect(inspected.playlists).toHaveLength(2)
    expect(inspected.playlists[0]).toMatchObject({
      index: 0,
      name: 'Warmup',
      folderPath: 'Club Sets',
      trackCount: 1
    })
    expect(inspected.playlists[1]).toMatchObject({
      index: 1,
      name: 'Headliner',
      folderPath: 'Club Sets',
      trackCount: 2
    })

    const headliner = await importExternalPlaylistAsMixtapeProject({
      playlistFilePath: xmlPath,
      playlistIndex: 1
    })
    expect(headliner.playlistName).toBe('Headliner')
    expect(headliner.trackCount).toBe(2)
    const rows = listMixtapeItems(headliner.playlistId)
    const firstInfo = JSON.parse(rows[0].infoJson!)
    expect(firstInfo.key).toBe('8A')
    expect(firstInfo.studioSourceGrid?.beatGridMap?.clips).toHaveLength(2)
    const secondInfo = JSON.parse(rows[1].infoJson!)
    expect(secondInfo.key).toBe('1B')
  })
})
