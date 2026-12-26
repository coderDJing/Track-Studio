import { describe, expect, it } from 'vitest'
import { CURRENT_SONG_STRUCTURE_ALGORITHM_VERSION } from './songStructure'
import { createSongBeatGridMapV2FromClips } from './songBeatGridMapV2'
import {
  DEFAULT_PLAYBACK_RANGE_SECTION_KINDS,
  PLAYBACK_RANGE_SECTION_OPTIONS,
  resolveInitialPlaybackRangeStartSec,
  resolvePlaybackRangeHandleVisual,
  resolvePlaybackSectionRangeResolution
} from './playbackRange'

it('offers each DJ label once and groups the current and legacy selection keys', () => {
  expect(PLAYBACK_RANGE_SECTION_OPTIONS).toEqual([
    { label: 'INTRO', kinds: ['intro'] },
    { label: 'GROOVE', kinds: ['body', 'groove'] },
    { label: 'BUILD', kinds: ['build'] },
    { label: 'DROP', kinds: DEFAULT_PLAYBACK_RANGE_SECTION_KINDS },
    { label: 'BREAKDOWN', kinds: ['breakdown'] },
    { label: 'BRIDGE', kinds: ['bridge'] },
    { label: 'OUTRO', kinds: ['outro'] }
  ])
})

const createDropStructure = (durationSec = 60) => ({
  formatVersion: 1,
  algorithmVersion: CURRENT_SONG_STRUCTURE_ALGORITHM_VERSION,
  source: 'algorithmic',
  durationSec,
  bpm: 128,
  firstBeatMs: 0,
  barBeatOffset: 0,
  phraseBars: 8,
  sections: [
    {
      startSec: 0,
      endSec: 16,
      startBar: 1,
      endBar: 8,
      phraseIndex: 0,
      kind: 'intro',
      confidence: 0.7,
      energy: 0.4,
      low: 0.35,
      high: 0.3,
      novelty: 0.2
    },
    {
      startSec: 16,
      endSec: 48,
      startBar: 9,
      endBar: 24,
      phraseIndex: 1,
      kind: 'drop',
      confidence: 0.82,
      energy: 0.8,
      low: 0.86,
      high: 0.58,
      novelty: 0.72
    }
  ]
})

describe('指定段落提前播放', () => {
  const settings = {
    enablePlaybackRange: true,
    playbackRangeMode: 'section',
    playbackRangeSectionKinds: ['drop'],
    playbackRangeSectionPreRollBars: 2
  }
  it.each([0, 1, 2, 4, 8])('旧版固定速度分析按 128 BPM 提前 %i 小节', (bars) => {
    const option = { ...settings, playbackRangeSectionPreRollBars: bars }
    const expected = 16 - (bars * 4 * 60) / 128
    expect(resolveInitialPlaybackRangeStartSec(option, createDropStructure(), 60)).toBe(expected)
    expect(resolvePlaybackSectionRangeResolution(option, createDropStructure()).ranges).toEqual([
      { startSec: expected, endSec: 48, kinds: ['drop'] }
    ])
  })

  it('按真实拍网跨过变速点倒数，起播与波形区间一致', () => {
    const grid = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 12, anchorSec: 12, bpm: 60, downbeatBeatOffset: 0 }
      ],
      'manual'
    )!
    const structure = {
      formatVersion: 2,
      algorithmVersion: 32,
      beatGridSignature: grid.signature,
      durationSec: 80,
      sections: [
        { kind: 'drop', startSec: 16, endSec: 48, startDownbeatOrdinal: 7, endDownbeatOrdinal: 15 }
      ]
    }
    // 四拍在 60 BPM 区间，另外四拍在 120 BPM 区间。
    expect(resolveInitialPlaybackRangeStartSec(settings, structure, 80, grid)).toBe(10)
    expect(resolvePlaybackRangeHandleVisual(settings, structure, 80, grid).lockedRanges).toEqual([
      { startPercent: 12.5, endPercent: 60 }
    ])
    expect(resolveInitialPlaybackRangeStartSec(settings, structure, 80)).toBe(16)
    expect(
      resolveInitialPlaybackRangeStartSec(
        settings,
        { ...structure, beatGridSignature: 'changed' },
        80,
        grid
      )
    ).toBe(16)
  })

  it('曲首不足时从零播放，越过实际曲长的段落不会凭提前量重新出现', () => {
    const structure = { ...createDropStructure(), bpm: 100 }
    const option = { ...settings, playbackRangeSectionPreRollBars: 8 }
    expect(resolveInitialPlaybackRangeStartSec(option, structure, 60)).toBe(0)
    expect(resolvePlaybackSectionRangeResolution(option, structure, 14).ranges).toEqual([])
  })

  it('不支持的值保持原起点，自定义区间和关闭区间均忽略提前量', () => {
    const first = (changes: Partial<typeof settings> & { startPlayPercent?: number }) =>
      resolveInitialPlaybackRangeStartSec({ ...settings, ...changes }, createDropStructure(), 60)
    expect(first({ playbackRangeSectionPreRollBars: 3 })).toBe(16)
    expect(first({ playbackRangeMode: 'custom', startPlayPercent: 25 })).toBe(15)
    expect(first({ enablePlaybackRange: false })).toBe(0)
  })
})

describe('resolvePlaybackRangeHandleVisual', () => {
  it('hides handles when range playback is disabled', () => {
    const visual = resolvePlaybackRangeHandleVisual(
      {
        enablePlaybackRange: false,
        playbackRangeMode: 'custom',
        startPlayPercent: 20,
        endPlayPercent: 80
      },
      null,
      60
    )
    expect(visual.visible).toBe(false)
    expect(visual.lockedRanges).toEqual([])
  })

  it('shows custom range handles at the configured percents', () => {
    const visual = resolvePlaybackRangeHandleVisual(
      {
        enablePlaybackRange: true,
        playbackRangeMode: 'custom',
        startPlayPercent: 20,
        endPlayPercent: 80
      },
      null,
      60
    )
    expect(visual).toMatchObject({
      visible: true,
      locked: false,
      startPercent: 20,
      endPercent: 80,
      lockedRanges: []
    })
  })

  it('shows locked section-range markers for matching sections', () => {
    const visual = resolvePlaybackRangeHandleVisual(
      {
        enablePlaybackRange: true,
        playbackRangeMode: 'section',
        playbackRangeSectionKinds: ['drop'],
        playbackRangeSectionMatchMode: 'all'
      },
      createDropStructure(80),
      80
    )
    expect(visual.visible).toBe(true)
    expect(visual.locked).toBe(true)
    expect(visual.lockedRanges).toEqual([
      {
        startPercent: 20,
        endPercent: 60
      }
    ])
  })
})
