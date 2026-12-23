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
  it('拖动中 Cue 和 Hot Cue 优先使用可见位置，联结的另一轨使用自己的定位锚点', () => {
    let pointer: number | null = 3.251
    const song = createSong({
      beatGridMap:
        createSongBeatGridMapV2FromFixedGrid({
          bpm: 120,
          firstBeatMs: 0,
          downbeatBeatOffset: 0
        }) ?? undefined
    })
    const params = {
      resolveDeckPlaying: () => false,
      resolveDeckCurrentSeconds: () => 2,
      resolveDeckRenderCurrentSeconds: () => 2,
      resolveDeckActiveDragAnchorSec: (deck: 'top' | 'bottom') =>
        deck === 'bottom' ? pointer : null,
      resolveDeckDurationSeconds: () => 180,
      resolveDeckGridBpm: () => 120,
      resolveDeckSong: () => song,
      resolveCuePointSec: resolveHorizontalBrowseCuePointSec
    }
    const q = useHorizontalBrowseDeckQuantize(params)
    expect(q.resolveDeckCuePlacementSec('bottom', 3.249)).toBe(3.5)
    expect(q.resolveDeckMarkerPlacementSec('bottom', 3.249)).toBe(3.5)
    expect(q.resolveDeckMarkerPlacementSec('top', 10.624)).toBe(10.5)
    pointer = null
    expect(q.resolveDeckCuePlacementSec('bottom', 3.249)).toBe(3)
    expect(q.resolveDeckMarkerPlacementSec('bottom')).toBe(2)
    q.toggleDeckQuantize('bottom')
    pointer = 0
    expect(q.resolveDeckCuePlacementSec('bottom', 3.249)).toBe(0)
    expect(q.resolveDeckMarkerPlacementSec('bottom', 3.249)).toBe(0)
  })

  it.each([{ entries: undefined }, { entries: [{ timeMs: 731, bpm: 120, beatNumber: 2 }] }])(
    '外部网格预览没有可画的有效条目时，Cue 与画布一起使用当前拍线 %j',
    ({ entries }) => {
      const song = createSong({
        externalSourceKind: 'usb',
        beatGridMap:
          createSongBeatGridMapV2FromFixedGrid({
            bpm: 120,
            firstBeatMs: 250,
            downbeatBeatOffset: 0
          }) ?? undefined,
        rekordboxGridEntries: [
          { timeMs: 120, bpm: 120, beatNumber: 1 },
          { timeMs: 620, bpm: 120, beatNumber: 2 }
        ]
      })
      const quantize = useHorizontalBrowseDeckQuantize({
        resolveDeckPlaying: () => false,
        resolveDeckCurrentSeconds: () => 0.72,
        resolveDeckRenderCurrentSeconds: () => 0.72,
        resolveDeckDurationSeconds: () => 180,
        resolveDeckGridBpm: () => 120,
        resolveDeckSong: () => song,
        resolveDeckDisplayRekordboxGridEntries: () => entries,
        resolveCuePointSec: resolveHorizontalBrowseCuePointSec
      })
      expect(quantize.resolveDeckCuePlacementSec('top')).toBe(0.75)
      expect(quantize.resolveDeckMarkerPlacementSec('top')).toBe(0.75)
      quantize.toggleDeckQuantize('top')
      expect(quantize.resolveDeckCuePlacementSec('top')).toBe(0.72)
    }
  )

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
