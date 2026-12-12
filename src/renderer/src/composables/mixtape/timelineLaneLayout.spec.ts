// Run: pnpm exec vitest run src/renderer/src/composables/mixtape/timelineLaneLayout.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { ref, type Ref } from 'vue'
import { createTimelineHelpersModule } from './timelineHelpers'
import {
  studioGridDetail,
  GRID_BEAT_LINE_ZOOM,
  GRID_DOWNBEAT_LINE_ZOOM,
  MIXTAPE_ENVELOPE_PREVIEW_BASE_LANE_HEIGHT,
  MIXTAPE_ENVELOPE_PREVIEW_COMPACT_LANE_HEIGHT,
  MIXTAPE_OVERVIEW_BASE_LANE_HEIGHT,
  MIXTAPE_OVERVIEW_COMPACT_LANE_HEIGHT,
  resolveMixtapeEnvelopePreviewLaneBaseHeight,
  resolveMixtapeOverviewLaneBaseHeight,
  resolveMixtapeTrackLaneBaseHeight
} from './constants'
import { resolveTimelineScalableBaseHeightByTrackCount } from './timelineVisualScaleConfig'
import {
  STUDIO_TRACK_MIN_HEIGHT,
  STUDIO_OVERVIEW_HEIGHT,
  STUDIO_RULER_HEIGHT,
  STUDIO_TRANSITION_STRIP_HEIGHT,
  studioTempoLaneHeight,
  studioTrackAreaHeight,
  studioViewportScale,
  visibleSampleRows,
  stepStudioLaneHeight
} from './studioTimelineGeometry'
import type { MixtapeTrack } from './types'

const createTrack = (id: string, laneIndex?: number): MixtapeTrack => ({
  id,
  mixOrder: 1,
  title: id,
  artist: '',
  duration: '4:00',
  filePath: `E:/Music/${id}.mp3`,
  originPath: '',
  originPlaylistUuid: null,
  startSec: 0,
  laneIndex
})

const createHelpers = (laneCount: Ref<number>, tracks: MixtapeTrack[] = [], scale = 1) => {
  const libraryUtils = {
    getLibraryTreeByUUID: vi.fn(() => null),
    findDirPathByUuid: vi.fn(() => '')
  }
  return createTimelineHelpersModule({
    zoom: { value: 1 },
    renderZoom: { value: 1 },
    tracks: { value: tracks },
    laneCount,
    mixtapeMixMode: { value: 'eq' },
    t: (key) => key,
    libraryUtils,
    waveformDataMap: new Map(),
    rawWaveformDataMap: new Map(),
    waveformInflight: new Set(),
    rawWaveformInflight: new Set(),
    waveformMinMaxCache: new Map(),
    rawWaveformPyramidMap: new Map(),
    timelineLayoutCache: new Map(),
    timelineLayoutVersion: { value: 0 },
    waveformVersion: { value: 0 },
    overviewWidth: { value: 0 },
    timelineVisualScale: { value: scale },
    waveformTileCache: new Map(),
    waveformTileCacheIndex: new Map(),
    waveformTileCacheTickRef: { value: 0 },
    waveformTileCacheLimitRef: { value: 100 }
  })
}

const resolveLayoutLanes = (
  laneCount: Ref<number>,
  tracks: MixtapeTrack[]
): Array<[string, number]> => {
  const helpers = createHelpers(laneCount, tracks)
  return helpers
    .buildSequentialLayoutForZoom(1)
    .layout.map((item) => [item.track.id, item.laneIndex] as [string, number])
}

describe('Mixtape 泳道数切换', () => {
  it('默认双轨，展开后是四条泳道', () => {
    const laneCount = ref(2)
    const helpers = createHelpers(laneCount)
    expect(helpers.laneIndices.value).toEqual([0, 1])
    laneCount.value = 4
    expect(helpers.laneIndices.value).toEqual([0, 1, 2, 3])
  })

  it('没有持久化泳道的曲目仍按双轨交替落位', () => {
    const tracks = [createTrack('a'), createTrack('b'), createTrack('c')]
    expect(resolveLayoutLanes(ref(2), tracks)).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 0]
    ])
    expect(resolveLayoutLanes(ref(4), tracks)).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 0]
    ])
  })

  it('四首真同时叠时收起成双轨会重新分配到两条泳道，而不是全堆在最后一条', () => {
    const tracks = [
      createTrack('a', 0),
      createTrack('b', 1),
      createTrack('c', 2),
      createTrack('d', 3)
    ]
    expect(resolveLayoutLanes(ref(2), tracks)).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 0],
      ['d', 1]
    ])
    expect(resolveLayoutLanes(ref(4), tracks)).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3]
    ])
  })

  it('收起成双轨只改显示，再展开回四轨能回到原位', () => {
    const tracks = [createTrack('a'), createTrack('d', 3)]
    expect(resolveLayoutLanes(ref(4), tracks)).toEqual([
      ['a', 0],
      ['d', 3]
    ])
    expect(resolveLayoutLanes(ref(2), tracks)).toEqual([
      ['a', 0],
      ['d', 1]
    ])
    // 模型里的 laneIndex 从未被改写，所以展开回 4 轨时 d 回到第 4 轨
    expect(tracks[1].laneIndex).toBe(3)
    expect(resolveLayoutLanes(ref(4), tracks)).toEqual([
      ['a', 0],
      ['d', 3]
    ])
  })

  it('展开成四轨时压缩单轨高度，不把时间线撑出视口', () => {
    const laneCount = ref(2)
    const helpers = createHelpers(laneCount)
    const twoLaneHeight = helpers.laneHeight.value
    laneCount.value = 4
    const fourLaneHeight = helpers.laneHeight.value
    expect(twoLaneHeight).toBe(resolveMixtapeTrackLaneBaseHeight(2))
    expect(fourLaneHeight).toBe(resolveMixtapeTrackLaneBaseHeight(4))
    expect(fourLaneHeight * 4).toBeLessThanOrEqual(twoLaneHeight * 2 + 50)
  })

  it('轨道区基准高度不会随泳道数暴涨', () => {
    const twoLane = resolveTimelineScalableBaseHeightByTrackCount(4, 2)
    const fourLane = resolveTimelineScalableBaseHeightByTrackCount(4, 4)
    expect(fourLane).toBeGreaterThan(twoLane)
    expect(fourLane - twoLane).toBeLessThan(120)
  })

  it.each([2, 4])(
    'uses the measured row height for drawing %i lanes in a short window',
    (count) => {
      const scale = studioViewportScale(235, count, false)
      const helpers = createHelpers(ref(count), [], scale)
      expect(helpers.laneHeight.value).toBe(STUDIO_TRACK_MIN_HEIGHT)
      expect(helpers.resolveLaneHeightForZoom(10)).toBe(helpers.laneHeight.value)
    }
  )

  it('draws bars at transition overview scale and finer beats only when there is room', () => {
    expect(studioGridDetail(0.5)).toBeLessThan(GRID_DOWNBEAT_LINE_ZOOM)
    expect(studioGridDetail(2)).toBeGreaterThanOrEqual(GRID_DOWNBEAT_LINE_ZOOM)
    expect(studioGridDetail(2)).toBeLessThan(GRID_BEAT_LINE_ZOOM)
    expect(studioGridDetail(4)).toBeGreaterThanOrEqual(GRID_BEAT_LINE_ZOOM)
  })

  it('steps up and down from fit without exceeding the deck bounds', () => {
    expect(stepStudioLaneHeight(157, 1)).toBe(160)
    expect(stepStudioLaneHeight(157, -1)).toBe(128)
    expect(stepStudioLaneHeight(68, -1)).toBe(68)
    expect(stepStudioLaneHeight(480, 1)).toBe(480)
    for (const count of [2, 4]) {
      const scale = studioViewportScale(310, count, true, 256, 0)
      expect(createHelpers(ref(count), [], scale).laneHeight.value).toBe(256)
    }
  })

  it('retains lane identities when collapsing empties and fits the decks to the new space', () => {
    const lanes = new Map([['clip', 1]])
    expect(visibleSampleRows(lanes, true)).toEqual([1])
    expect(visibleSampleRows(lanes, false)).toEqual([0, 1])
    expect(visibleSampleRows(new Map(), true)).toEqual([])
    const sparse = new Map([
      ['a', 9],
      ['b', 2],
      ['c', 9]
    ])
    expect(visibleSampleRows(sparse, true)).toEqual([2, 9])
    expect(visibleSampleRows(sparse, false, 1)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(visibleSampleRows(new Map(), false, 3)).toEqual([0, 1, 2])
    const height = (n: number) =>
      Math.round(studioViewportScale(500, 2, false, 0, n) * resolveMixtapeTrackLaneBaseHeight(2))
    expect(height(0) - height(2)).toBe(32)
    expect(studioTrackAreaHeight(2, height(1), 24, 1)).toBe(
      studioTrackAreaHeight(2, height(0), 24, 0)
    )
  })

  it('computes whole song rows without clipping the tempo lane at odd viewport heights', () => {
    const viewportHeight = 593
    const laneCount = 2
    for (const expanded of [false, true]) {
      const tempoHeight = studioTempoLaneHeight(expanded)
      const scale = studioViewportScale(viewportHeight, laneCount, expanded)
      const laneHeight = Math.round(scale * resolveMixtapeTrackLaneBaseHeight(laneCount))
      const usedHeight =
        STUDIO_OVERVIEW_HEIGHT +
        STUDIO_RULER_HEIGHT +
        STUDIO_TRANSITION_STRIP_HEIGHT +
        studioTrackAreaHeight(laneCount, laneHeight, tempoHeight)
      expect(viewportHeight - usedHeight).toBeGreaterThanOrEqual(0)
      expect(viewportHeight - usedHeight).toBeLessThan(laneCount)
    }
  })

  it('四轨时把包络预览与概览压薄，把高度让给泳道区', () => {
    expect(resolveMixtapeEnvelopePreviewLaneBaseHeight(2)).toBe(
      MIXTAPE_ENVELOPE_PREVIEW_BASE_LANE_HEIGHT
    )
    expect(resolveMixtapeEnvelopePreviewLaneBaseHeight(4)).toBe(
      MIXTAPE_ENVELOPE_PREVIEW_COMPACT_LANE_HEIGHT
    )
    expect(resolveMixtapeOverviewLaneBaseHeight(2)).toBe(MIXTAPE_OVERVIEW_BASE_LANE_HEIGHT)
    expect(resolveMixtapeOverviewLaneBaseHeight(4)).toBe(MIXTAPE_OVERVIEW_COMPACT_LANE_HEIGHT)
    expect(MIXTAPE_ENVELOPE_PREVIEW_COMPACT_LANE_HEIGHT).toBeLessThan(
      MIXTAPE_ENVELOPE_PREVIEW_BASE_LANE_HEIGHT
    )
    expect(MIXTAPE_OVERVIEW_COMPACT_LANE_HEIGHT).toBeLessThan(MIXTAPE_OVERVIEW_BASE_LANE_HEIGHT)
  })
})
