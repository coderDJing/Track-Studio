import { computed, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { createTimelineHelpersModule } from './timelineHelpers'
import { createTimelineTransportResolversModule } from './timelineTransportResolvers'
import type { MixtapeTrack } from './types'

const track = (id: string, startSec: number, duration = '02:00'): MixtapeTrack => ({
  id,
  title: id,
  artist: '',
  mixOrder: 1,
  filePath: `${id}.mp3`,
  originPath: '',
  duration,
  bpm: 120,
  originalBpm: 120,
  startSec
})

const createScene = (
  initialTracks = [track('a', 0), track('b', 80), track('last', 160)],
  zoom = 1
) => {
  const tracks = ref(initialTracks)
  const renderZoom = ref(zoom)
  const layoutVersion = ref(0)
  const helpers = createTimelineHelpersModule({
    tracks,
    zoom: renderZoom,
    renderZoom,
    mixtapeMixMode: ref('eq'),
    t: (key) => key,
    libraryUtils: { getLibraryTreeByUUID: () => null, findDirPathByUuid: () => '' },
    waveformDataMap: new Map(),
    rawWaveformDataMap: new Map(),
    waveformInflight: new Set(),
    rawWaveformInflight: new Set(),
    waveformMinMaxCache: new Map(),
    rawWaveformPyramidMap: new Map(),
    timelineLayoutCache: new Map(),
    timelineLayoutVersion: layoutVersion,
    waveformVersion: ref(0),
    overviewWidth: ref(1000),
    timelineVisualScale: ref(1),
    waveformTileCache: new Map(),
    waveformTileCacheIndex: new Map(),
    waveformTileCacheTickRef: ref(0),
    waveformTileCacheLimitRef: ref(100)
  })
  const layout = computed(() => {
    void layoutVersion.value
    return helpers.buildSequentialLayoutForZoom(renderZoom.value)
  })
  const playheadSec = ref(0)
  const playing = ref(true)
  const visible = ref(true)
  const transportDuration = ref(helpers.computeTimelineDuration())
  const scrollLeft = ref(0)
  const trackSolo = ref<{ id: string; dry: boolean } | null>(null)
  const resolvers = createTimelineTransportResolversModule({
    trackSolo,
    tracks,
    timelineLayout: layout,
    normalizedRenderZoom: helpers.normalizedRenderZoom,
    timelineScrollLeft: scrollLeft,
    timelineViewportWidth: ref(800),
    rulerRef: ref(null),
    playheadSec,
    playheadVisible: visible,
    transportPlaying: playing,
    transportPreloadDone: ref(0),
    transportPreloadTotal: ref(0),
    transportDurationSecRef: transportDuration,
    computeTimelineDuration: helpers.computeTimelineDuration,
    resolveRenderPxPerSec: helpers.resolveRenderPxPerSec,
    buildSequentialLayoutForZoom: helpers.buildSequentialLayoutForZoom,
    clampNumber: (value, min, max) => Math.max(min, Math.min(max, value)),
    segmentMuteGain: 0.0001
  })
  const markerLeft = () => Number.parseFloat(resolvers.overviewPlayheadStyle.value.left)
  const lastRect = () => {
    const last = layout.value.layout.at(-1)!
    const style = helpers.resolveOverviewTrackStyle(last)
    const left = Number.parseFloat(style.left)
    return { left, right: left + Number.parseFloat(style.width) }
  }
  return {
    trackSolo,
    helpers,
    layout,
    playheadSec,
    playing,
    visible,
    transportDuration,
    scrollLeft,
    renderZoom,
    resolvers,
    markerLeft,
    lastRect
  }
}

describe('mixtape overview playback coordinates', () => {
  it.each([0.1, 1, 20])('stays inside the final rectangle until its end at zoom %s', (zoom) => {
    const scene = createScene(undefined, zoom)
    const last = scene.lastRect()
    let previous = last.left
    for (const sec of [200, 240, 270, 275, 279, 279.9]) {
      scene.playheadSec.value = sec
      const left = scene.markerLeft()
      expect(left).toBeGreaterThan(previous)
      expect(left).toBeLessThan(last.right)
      previous = left
    }
    scene.playheadSec.value = 280
    expect(scene.markerLeft()).toBeCloseTo(last.right, 8)
    // The trailing canvas space stays visible after the last track, with no playback in it.
    expect(scene.markerLeft()).toBeLessThan(100)
  })

  it('starts at the first rectangle rather than at the outside edge of the canvas', () => {
    const scene = createScene()
    const first = scene.layout.value.layout[0]
    expect(scene.markerLeft()).toBeCloseTo(
      Number.parseFloat(scene.helpers.resolveOverviewTrackStyle(first).left),
      8
    )
    expect(scene.markerLeft()).toBeGreaterThan(0)
  })

  it('keeps advancing near the end even when the audio plan duration differs from the display', () => {
    const scene = createScene()
    scene.transportDuration.value = 200
    const positions = [240, 270, 279].map((sec) => {
      scene.playheadSec.value = sec
      return scene.markerLeft()
    })
    expect(positions[1]).toBeGreaterThan(positions[0])
    expect(positions[2]).toBeGreaterThan(positions[1])
    expect(positions[2]).toBeLessThan(scene.lastRect().right)
  })

  it('uses the same position after pause and at the final completed frame', () => {
    const scene = createScene()
    scene.playheadSec.value = 279
    const beforePause = scene.markerLeft()
    scene.playing.value = false
    expect(scene.markerLeft()).toBe(beforePause)
    expect(scene.resolvers.overviewPlayheadStyle.value.opacity).toBe('0.45')
    scene.playheadSec.value = 280
    expect(scene.markerLeft()).toBeCloseTo(scene.lastRect().right, 8)
  })

  it('uses the updated pixel scale after zooming and stays independent of timeline scrolling', () => {
    const scene = createScene()
    scene.playheadSec.value = 279
    scene.renderZoom.value = 3
    scene.helpers.clearTimelineLayoutCache()
    const pxPerSec = scene.helpers.resolveRenderPxPerSec(scene.renderZoom.value)
    const expected =
      ((TIMELINE_SIDE_PADDING_PX + 279 * pxPerSec) / scene.layout.value.totalWidth) * 100
    expect(scene.markerLeft()).toBeCloseTo(expected, 8)
    scene.scrollLeft.value = scene.layout.value.totalWidth - 800
    expect(scene.markerLeft()).toBeCloseTo(expected, 8)
    const primaryBefore = Number.parseFloat(scene.resolvers.timelinePlayheadStyle.value.left)
    scene.playheadSec.value = 279.5
    expect(scene.markerLeft()).toBeGreaterThan(expected)
    expect(Number.parseFloat(scene.resolvers.timelinePlayheadStyle.value.left)).toBeGreaterThan(
      primaryBefore
    )
  })

  it('aligns a short project with its rectangle even with large trailing canvas space', () => {
    const scene = createScene([track('short', 0, '00:10')], 0.1)
    scene.playheadSec.value = 9
    expect(scene.markerLeft()).toBeLessThan(scene.lastRect().right)
    scene.playheadSec.value = 10
    expect(scene.markerLeft()).toBeCloseTo(scene.lastRect().right, 8)
  })

  it('handles an empty timeline without exposing a visible marker', () => {
    const scene = createScene([])
    scene.visible.value = false
    expect(Number.isFinite(scene.markerLeft())).toBe(true)
    expect(scene.resolvers.overviewPlayheadStyle.value.opacity).toBe('0')
  })
})

it('solos the clicked track on one loop pass for playback and split export sections', () => {
  const a = track('a', 0)
  a.vocalOnlyRanges = [{ startSec: 8, endSec: 12 }]
  a.vocalEnvelope = [
    { sec: 0, gain: 0.0001 },
    { sec: 16, gain: 0.0001 }
  ]
  a.gainEnvelope = [
    { sec: 0, gain: 0.4 },
    { sec: 16, gain: 0.4 }
  ]
  const { resolvers } = createScene([a, track('b', 4)])
  const entry = {
    startSec: 0,
    trackId: 'a',
    duration: 20,
    trackDuration: 20,
    localStartSec: 0,
    tempoSnapshot: {
      baseDurationSec: 16,
      loopSegments: [{ startSec: 4, endSec: 8, repeatCount: 1 }]
    },
    mixEnvelopes: {},
    mixEnvelopeSources: {},
    volumeMuteSegments: []
  }
  const gain = resolvers.resolveEntryEnvelopeValue
  for (const stem of ['bass', 'drums', 'inst'] as const) {
    for (const sec of [4, 7.99, 12, 16]) expect(gain(entry, stem, sec)).toBe(1)
    for (const sec of [8, 9, 11.99]) expect(gain(entry, stem, sec)).toBe(0.0001)
    expect(gain({ ...entry, localStartSec: 8, duration: 4 }, stem, 1)).toBe(0.0001)
    expect(gain({ ...entry, trackId: 'b' }, stem, 9)).toBe(1)
  }
  expect(gain(entry, 'vocal', 7.99)).toBe(0.0001)
  expect(gain(entry, 'vocal', 8)).toBe(1)
  expect(gain(entry, 'vocal', 12)).toBe(0.0001)
  expect(gain(entry, 'gain', 9)).toBe(0.4)
  a.bassMuteRanges = [{ startSec: 12, endSec: 16 }]
  expect(gain(entry, 'bass', 13)).toBe(0.0001)
  expect(gain(entry, 'drums', 13)).toBe(1)
  expect(gain(entry, 'bass', 16)).toBe(1)
  expect(gain({ ...entry, rangeEq: true }, 'vocal', 6)).toBe(1)
  expect(gain({ ...entry, rangeEq: true }, 'bass', 13)).toBe(0.0001)

  const replaced = { ...entry, startSec: 5, replacementRanges: [{ start: 8, end: 12 }] }
  expect(gain(replaced, 'volume', 2)).toBe(1)
  expect(gain(replaced, 'volume', 3)).toBe(0)
  expect(gain(replaced, 'volume', 7)).toBe(1)
  expect(gain({ ...replaced, sampleClip: true }, 'volume', 3)).toBe(1)
  expect(gain({ ...replaced, sampleClip: true, echoTap: { sourceId: a.id } }, 'volume', 3)).toBe(0)
})

it('bypasses just volume and EQ on the live solo, retaining cuts, trim and export automation', () => {
  const song = track('a', 0)
  song.volumeEnvelope = song.lowEnvelope = [
    { sec: 0, gain: 0.5 },
    { sec: 16, gain: 0.5 }
  ]
  song.volumeMuteSegments = [{ startSec: 8, endSec: 10 }]
  const { resolvers, trackSolo } = createScene([song])
  const entry = {
    trackId: 'a',
    startSec: 0,
    duration: 16,
    mixEnvelopes: {},
    mixEnvelopeSources: {},
    volumeMuteSegments: [],
    studioGain: 0.7
  }
  const sample = resolvers.resolveEntryEnvelopeValue
  trackSolo.value = { id: 'a', dry: true }
  expect(sample(entry, 'volume', 4, true)).toBe(1)
  expect(sample(entry, 'gain', 4, true)).toBe(0.7)
  expect(sample(entry, 'volume', 9, true)).toBe(0.0001)
  expect(resolvers.resolveEntryEqDbValue(entry, 'low', 4, true)).toBe(0)
  expect(sample(entry, 'volume', 4)).toBe(0.5)
  expect(sample(entry, 'low', 4)).toBe(0.5)
  trackSolo.value = { id: 'a', dry: false }
  expect(sample(entry, 'low', 4, true)).toBe(0.5)
  trackSolo.value = { id: 'other', dry: true }
  expect(sample(entry, 'volume', 4, true)).toBe(0.5)
})

it('keeps the audition draft when sampling EQ while live playback uses the stored curve', () => {
  const saved = track('a', 0)
  saved.lowEnvelope = [
    { sec: 0, gain: 1 },
    { sec: 16, gain: 1 }
  ]
  const preview = {
    ...saved,
    lowEnvelope: [
      { sec: 0, gain: 0.1 },
      { sec: 16, gain: 0.1 }
    ]
  }
  const { resolvers } = createScene([saved])
  const entry = {
    trackId: 'a',
    startSec: 0,
    duration: 16,
    mixEnvelopes: { low: preview.lowEnvelope },
    mixEnvelopeSources: { low: preview.lowEnvelope },
    volumeMuteSegments: []
  }
  expect(resolvers.resolveEntryEnvelopeValue({ ...entry, previewTrack: preview }, 'low', 4)).toBe(
    0.1
  )
  expect(resolvers.resolveEntryEnvelopeValue(entry, 'low', 4)).toBe(1)
})
