import { describe, expect, it } from 'vitest'
import type { ISongInfo } from '../../../../types/globals'
import type { SongStructureAnalysis } from '../../../../shared/songStructure'
import type { SongStructureSectionKind } from '../../../../shared/songStructureCommon'
import {
  patchHorizontalBrowseRuntimeSongSnapshots,
  type HorizontalBrowseSongSnapshotRuntime
} from './horizontalBrowseSongSnapshotPatch'
import {
  mergeHorizontalBrowseSongWithSharedGrid,
  mergeHorizontalBrowseSongWithHotCues,
  mergeHorizontalBrowseSongWithMemoryCues
} from './horizontalBrowseShellSongs'
import { createSongBeatGridMapV2FromFixedGrid } from '../../../../shared/songBeatGridMapV2'

const FILE_PATH = 'G:\\FRKB_database-A\\library\\FilterLibrary\\test.mp3'

const createStructure = (kind: SongStructureSectionKind): SongStructureAnalysis => ({
  formatVersion: 1,
  algorithmVersion: 22,
  source: 'algorithmic',
  durationSec: 64,
  bpm: 128,
  firstBeatMs: 0,
  barBeatOffset: 0,
  phraseBars: 8,
  sections: [
    {
      startSec: 0,
      endSec: 64,
      startBar: 1,
      endBar: 32,
      phraseIndex: 0,
      kind,
      confidence: 0.8,
      energy: 0.7,
      low: 0.7,
      high: 0.5,
      novelty: 0.2
    }
  ]
})

const createSong = (songStructure: SongStructureAnalysis): ISongInfo => ({
  filePath: FILE_PATH,
  fileName: 'test.mp3',
  fileFormat: 'MP3',
  cover: null,
  title: 'test',
  artist: '',
  album: '',
  duration: '64',
  genre: '',
  label: '',
  bitrate: undefined,
  container: undefined,
  bpm: 128,
  firstBeatMs: 0,
  songStructure
})

describe('useHorizontalBrowseDeckSongSync', () => {
  it('保留原生 Serato 网格，只有用户手动重分析后才切到 FRKB 网格', () => {
    const native = createSongBeatGridMapV2FromFixedGrid({
      bpm: 128,
      firstBeatMs: 120,
      downbeatBeatOffset: 0,
      source: 'serato'
    })
    const analyzed = createSongBeatGridMapV2FromFixedGrid({
      bpm: 126,
      firstBeatMs: 240,
      downbeatBeatOffset: 0,
      source: 'analysis'
    })
    if (!native || !analyzed) throw new Error('grid fixture failed')
    const song = { ...createSong(createStructure('groove')), beatGridMap: native }
    expect(
      mergeHorizontalBrowseSongWithSharedGrid(song, {
        filePath: FILE_PATH,
        beatGridMap: analyzed,
        bpm: 126
      })
    ).toBe(song)
    expect(
      mergeHorizontalBrowseSongWithSharedGrid(song, {
        filePath: FILE_PATH,
        beatGridMap: analyzed,
        bpm: 126,
        externalBeatGridPreference: 'frkb-manual'
      }).beatGridMap?.signature
    ).toBe(analyzed.signature)
  })

  it('网格更新保留历史段落结果', () => {
    const songStructure = createStructure('groove')
    const song = createSong(songStructure)
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 130,
      firstBeatMs: 125,
      downbeatBeatOffset: 1,
      source: 'manual'
    })
    if (!beatGridMap) throw new Error('v2 grid fixture failed')

    const updated = mergeHorizontalBrowseSongWithSharedGrid(song, {
      filePath: FILE_PATH,
      beatGridMap
    })

    expect(updated.beatGridMap?.signature).toBe(beatGridMap.signature)
    expect(updated.songStructure).toEqual(songStructure)
  })

  it('手动编辑网格或强制重分析后会清掉过期的 rekordboxGridEntries', () => {
    const rekordboxGrid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 178,
      firstBeatMs: 31,
      downbeatBeatOffset: 1,
      source: 'rekordbox'
    })
    const manualGrid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 178,
      firstBeatMs: 98,
      downbeatBeatOffset: 3,
      source: 'manual'
    })
    if (!rekordboxGrid || !manualGrid) throw new Error('v2 grid fixture failed')

    const song: ISongInfo = {
      ...createSong(createStructure('groove')),
      beatGridMap: rekordboxGrid,
      rekordboxGridEntries: [
        { timeMs: 31, bpm: 178, beatNumber: 4 },
        { timeMs: 368, bpm: 178, beatNumber: 1 }
      ]
    }
    const updated = mergeHorizontalBrowseSongWithSharedGrid(song, {
      filePath: FILE_PATH,
      beatGridMap: manualGrid
    })

    expect(updated.beatGridMap?.signature).toBe(manualGrid.signature)
    expect(updated.rekordboxGridEntries).toBeUndefined()
  })

  it('网格更新同步明确支持的 BPM，但不把其他投影根字段写回歌曲副本', () => {
    const song = createSong(createStructure('groove'))
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 130,
      firstBeatMs: 125,
      downbeatBeatOffset: 1,
      source: 'manual'
    })
    if (!beatGridMap) throw new Error('v2 grid fixture failed')

    const legacyShapedPayload = {
      filePath: FILE_PATH,
      bpm: 130,
      firstBeatMs: 125,
      downbeatBeatOffset: 1,
      beatGridSource: 'manual',
      beatGridMap
    }
    const updated = mergeHorizontalBrowseSongWithSharedGrid(song, legacyShapedPayload)

    expect(updated.beatGridMap?.signature).toBe(beatGridMap.signature)
    expect(updated.bpm).toBe(130)
    expect(updated.firstBeatMs).toBe(0)
    expect(updated.downbeatBeatOffset).toBeUndefined()
    expect(updated.beatGridSource).toBeUndefined()
  })

  it('段落更新会同步播放快照和 Deck 来源歌单', () => {
    const oldStructure = createStructure('groove')
    const nextStructure = createStructure('drop')
    const runtime: HorizontalBrowseSongSnapshotRuntime = {
      playingData: {
        playingSong: createSong(oldStructure),
        playingSongListData: [createSong(oldStructure)]
      },
      horizontalBrowseDecks: {
        topSongListData: [createSong(oldStructure)],
        bottomSongListData: [createSong(oldStructure)]
      },
      externalPlaylist: { songs: [createSong(oldStructure)] },
      songsArea: { songInfoArr: [createSong(oldStructure)] },
      songsAreaPanels: {
        panes: {
          single: { songInfoArr: [createSong(oldStructure)] },
          left: { songInfoArr: [] },
          right: { songInfoArr: [] }
        }
      }
    }

    patchHorizontalBrowseRuntimeSongSnapshots(
      runtime,
      { filePath: FILE_PATH, songStructure: nextStructure },
      (song, payload) =>
        song.filePath === payload.filePath
          ? { ...song, songStructure: payload.songStructure }
          : song
    )

    const resolveKind = (song: ISongInfo | null | undefined) =>
      song?.songStructure?.sections[0]?.kind
    expect(resolveKind(runtime.playingData.playingSong)).toBe('drop')
    expect(resolveKind(runtime.playingData.playingSongListData[0])).toBe('drop')
    expect(resolveKind(runtime.horizontalBrowseDecks.topSongListData[0])).toBe('drop')
    expect(resolveKind(runtime.horizontalBrowseDecks.bottomSongListData[0])).toBe('drop')
    expect(resolveKind(runtime.externalPlaylist.songs[0])).toBe('drop')
    expect(resolveKind(runtime.songsArea.songInfoArr[0])).toBe('drop')
    expect(resolveKind(runtime.songsAreaPanels.panes.single.songInfoArr[0])).toBe('drop')
  })
})

it('updates only the USB libraries that share the edited analysis files on the two decks', () => {
  const source = {
    rootPath: 'G:/',
    libraryType: 'oneLibrary',
    trackId: 7,
    usbUuid: 'disk'
  } as const
  const song = {
    ...createSong(createStructure('groove')),
    pioneerUsbSource: source,
    beatGridMap: createSongBeatGridMapV2FromFixedGrid({
      bpm: 128,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'rekordbox'
    })!
  }
  const second: ISongInfo = {
    ...song,
    pioneerUsbSource: { ...source, libraryType: 'deviceLibrary', trackId: 3 }
  }
  const payload = {
    filePath: FILE_PATH,
    hotCues: [{ slot: 0, sec: 1 }],
    memoryCues: [{ sec: 2 }],
    bpm: 132,
    beatGridMap: createSongBeatGridMapV2FromFixedGrid({
      bpm: 132,
      firstBeatMs: 100,
      downbeatBeatOffset: 0,
      source: 'rekordbox'
    }),
    usbScope: {
      source,
      libraries: ['oneLibrary'] as import('@shared/pioneerUsbWrite').PioneerUsbLibraryType[]
    }
  }
  expect(mergeHorizontalBrowseSongWithSharedGrid(song, payload).bpm).toBe(132)
  for (const merge of [
    mergeHorizontalBrowseSongWithSharedGrid,
    mergeHorizontalBrowseSongWithHotCues,
    mergeHorizontalBrowseSongWithMemoryCues
  ]) {
    expect(merge(song, payload)).not.toBe(song)
    expect(merge(second, payload)).toBe(second)
    expect(
      merge({ ...song, pioneerUsbSource: { ...source, usbUuid: 'replacement' } }, payload).bpm
    ).toBe(128)
  }
  payload.usbScope.libraries.push('deviceLibrary')
  expect(mergeHorizontalBrowseSongWithSharedGrid(second, payload).bpm).toBe(132)
})
