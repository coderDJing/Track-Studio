import { describe, expect, it } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { resolveHorizontalBrowseCuePointSec } from './horizontalBrowseDetailMath'
import { useHorizontalBrowseDeckQuantize } from './useHorizontalBrowseDeckQuantize'

const createSong = (overrides: Partial<ISongInfo> = {}): ISongInfo => ({
  filePath: 'E:\\FRKB_database\\library\\SetLibrary\\__set_custody__\\track.mp3',
  fileName: 'track.mp3',
  fileFormat: 'MP3',
  cover: null,
  title: 'track',
  artist: '',
  album: '',
  duration: '03:00',
  genre: '',
  label: '',
  bitrate: undefined,
  container: undefined,
  ...overrides
})

describe('useHorizontalBrowseDeckQuantize', () => {
  it('开启 Quantize 暂停按 C 时优先使用大波形实时编辑后的 beatGridMap，且不受残留 rekordboxGridEntries 影响', () => {
    const staleSongGrid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'rekordbox'
    })
    const editedDisplayGrid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 250,
      downbeatBeatOffset: 0,
      source: 'manual'
    })
    if (!staleSongGrid || !editedDisplayGrid) throw new Error('grid fixture failed')

    const song = createSong({
      beatGridMap: staleSongGrid,
      rekordboxGridEntries: [
        { timeMs: 0, bpm: 120, beatNumber: 1 },
        { timeMs: 500, bpm: 120, beatNumber: 2 },
        { timeMs: 1000, bpm: 120, beatNumber: 3 }
      ]
    })

    const quantize = useHorizontalBrowseDeckQuantize({
      resolveDeckPlaying: () => false,
      resolveDeckCurrentSeconds: () => 0.72,
      resolveDeckRenderCurrentSeconds: () => 0.72,
      resolveDeckDurationSeconds: () => 180,
      resolveDeckGridBpm: () => 120,
      resolveDeckSong: () => song,
      resolveDeckDisplayBeatGridMap: () => editedDisplayGrid,
      resolveCuePointSec: resolveHorizontalBrowseCuePointSec
    })

    expect(quantize.resolveDeckCuePlacementSec('top')).toBe(0.75)
    expect(quantize.resolveDeckMarkerPlacementSec('top')).toBe(0.75)
  })

  it('外部 Rekordbox U 盘曲目按实际渲染的 rekordboxGridEntries 吸附 Cue 和 HotCue', () => {
    const songGrid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'rekordbox'
    })
    if (!songGrid) throw new Error('grid fixture failed')

    const previewEntries = [
      { timeMs: 120, bpm: 120, beatNumber: 1 },
      { timeMs: 620, bpm: 120, beatNumber: 2 },
      { timeMs: 1120, bpm: 120, beatNumber: 3 }
    ]
    const song = createSong({
      externalSourceKind: 'usb',
      beatGridMap: songGrid,
      rekordboxGridEntries: [
        { timeMs: 0, bpm: 120, beatNumber: 1 },
        { timeMs: 500, bpm: 120, beatNumber: 2 }
      ]
    })

    const quantize = useHorizontalBrowseDeckQuantize({
      resolveDeckPlaying: () => false,
      resolveDeckCurrentSeconds: () => 0.65,
      resolveDeckRenderCurrentSeconds: () => 0.65,
      resolveDeckDurationSeconds: () => 180,
      resolveDeckGridBpm: () => 120,
      resolveDeckSong: () => song,
      resolveDeckDisplayRekordboxGridEntries: () => previewEntries,
      resolveCuePointSec: resolveHorizontalBrowseCuePointSec
    })

    expect(quantize.resolveDeckCuePlacementSec('top')).toBe(0.62)
    expect(quantize.resolveDeckMarkerPlacementSec('top')).toBe(0.62)
  })
})
