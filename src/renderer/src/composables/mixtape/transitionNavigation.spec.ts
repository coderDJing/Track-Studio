import { afterEach, expect, it } from 'vitest'
import { resetMixtapeGlobalTempoState, mixtapeGlobalTempoEnvelope } from './mixtapeGlobalTempoState'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import {
  createTimelineBeatSeek,
  masterClock,
  resolveTrackEchoTiming,
  visibleStudioBars
} from './timelineBeatNavigation'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { adjacentTransitions, buildTransitionStops } from './transitionNavigation'
import type { TimelineTrackLayout } from './types'

function clip(startSec: number, laneIndex: number): TimelineTrackLayout {
  const track = {
    id: String(laneIndex),
    mixOrder: 1,
    title: '',
    artist: '',
    duration: '00:12',
    filePath: '',
    originPath: '',
    bpm: 120,
    startSec,
    laneIndex
  }
  return { track, startSec, laneIndex, startX: 0, width: 100 }
}
const stopsFor = (...items: TimelineTrackLayout[]) =>
  buildTransitionStops(
    items,
    () => 12,
    () => 12
  )
afterEach(() => resetMixtapeGlobalTempoState())

it('places visible bar labels on project downbeats across a tempo ramp and phase offset', () => {
  mixtapeGlobalTempoEnvelope.value = [
    { sec: 0, bpm: 95 },
    { sec: 32, bpm: 150 }
  ]
  const clock = masterClock(0.25)!
  const all = visibleStudioBars(clock, 80, 0, 640, 32)
  expect(all[0].label).toBe('1')
  expect(all[0].sec).toBeCloseTo(0.25, 4)
  const scrolled = visibleStudioBars(clock, 80, 480, 640, 32)
  expect(Number(scrolled[0].label)).toBeGreaterThan(1)
  for (const tick of scrolled) {
    const x = Number.parseFloat(tick.left)
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x).toBeLessThanOrEqual(640)
    expect(x).toBeCloseTo(TIMELINE_SIDE_PADDING_PX + tick.sec * 80 - 480)
    expect(clock.beatAt(tick.sec)).toBeCloseTo((Number(tick.label) - 1) * 4, 3)
  }
  expect(visibleStudioBars(clock, 80, 4000, 640, 32)).toEqual([])
})

it('uses audible seconds across lanes and merges coincident entrances', () => {
  expect(stopsFor(clip(0, 0), clip(8, 1), clip(8, 2), clip(20, 0))).toEqual([
    { start: 8, preview: 6, end: 20 }
  ])
  expect(stopsFor(clip(0, 0), clip(5, 0))).toEqual([])
})
it('counts back four musical beats across a tempo ramp and clamps at the project start', () => {
  const points = [
    { sec: 0, bpm: 90 },
    { sec: 16, bpm: 160 }
  ]
  mixtapeGlobalTempoEnvelope.value = points
  const grid = createMixtapeMasterGrid({ points, fallbackBpm: 90 })
  const stops = stopsFor(clip(0, 0), clip(0.5, 1), clip(8, 2))
  expect(stops[0].preview).toBe(0)
  expect(grid.mapSecToBeats(8) - grid.mapSecToBeats(stops[1].preview)).toBeCloseTo(4, 3)
})
it('steps both ways from the pre-roll, including when two pre-rolls share the same time', () => {
  const stops = stopsFor(clip(0, 0), clip(0.2, 1), clip(1, 2))
  expect(adjacentTransitions(stops, -Infinity, null).next).toBe(stops[0])
  expect(adjacentTransitions(stops, 0, 0.2).next).toBe(stops[1])
  expect(adjacentTransitions(stops, 0, 1).previous).toBe(stops[0])
  expect(adjacentTransitions(stops, 0, 1).next).toBeUndefined()
  expect(adjacentTransitions(stops, 20, null).previous).toBe(stops[1])
})

it('moves by four or thirty-two musical beats across a master tempo ramp and count-in', () => {
  const points = [
    { sec: 0, bpm: 90 },
    { sec: 16, bpm: 160 }
  ]
  mixtapeGlobalTempoEnvelope.value = points
  const grid = createMixtapeMasterGrid({ points, fallbackBpm: 90 })
  const seek = createTimelineBeatSeek(
    [clip(-2, 0)],
    () => 42,
    () => 42
  )
  for (const beats of [4, 32]) {
    const target = seek(2, beats)
    expect(grid.mapSecToBeats(target) - grid.mapSecToBeats(2)).toBeCloseTo(beats, 3)
    expect(seek(target, -beats)).toBeCloseTo(2, 3)
  }
  expect(seek(seek(-1, 4), -4)).toBeCloseTo(-1, 3)
})
it('keeps relative beat position across an overlap, a tempo change and a silent gap', () => {
  const second = clip(6, 1)
  second.track.bpm = 60
  const third = clip(24, 0)
  const seek = createTimelineBeatSeek(
    [third, second, clip(0, 0)],
    () => 12,
    () => 12
  )
  expect(seek(11, 4)).toBeCloseTo(14, 3)
  expect(seek(14, -4)).toBeCloseTo(11, 3)
  expect(seek(23, 4)).toBeCloseTo(25.5, 3)
  expect(seek(25.5, -4)).toBeCloseTo(23, 3)
})

it('retimes an existing echo when the project tempo changes, keeping its cut at the saved location', () => {
  const track = { ...clip(0, 0).track, echoOuts: [{ startSec: 6, endSec: 12, beatSec: 0.5 }] }
  for (const bpm of [120, 96, 150]) {
    mixtapeGlobalTempoEnvelope.value = [
      { sec: 0, bpm },
      { sec: 24, bpm }
    ]
    const [effect] = resolveTrackEchoTiming(track, 2, () => 12)
    expect(effect.startSec).toBe(6)
    expect(effect.beatSec).toBeCloseTo(60 / bpm)
  }
  expect(track.echoOuts[0].beatSec).toBe(0.5)
})
