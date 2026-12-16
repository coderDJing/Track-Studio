import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec
} from './mixtapeGlobalTempoState'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { MixtapeTrack, MixtapeBpmPoint, TimelineTrackLayout } from './types'
import { TIMELINE_SIDE_PADDING_PX } from './constants'

function beatClock(grid: ReturnType<typeof createMixtapeMasterGrid>, origin: number) {
  const initialBpm = grid.sampleBpmAtSec(0)
  const firstBeat = grid.mapSecToBeats(0)
  return {
    beatAt(sec: number) {
      const local = sec - origin
      return local < 0 ? firstBeat + (local * initialBpm) / 60 : grid.mapSecToBeats(local)
    },
    timeAt(beat: number) {
      return (
        origin +
        (beat < firstBeat ? ((beat - firstBeat) * 60) / initialBpm : grid.mapBeatsToSec(beat))
      )
    }
  }
}

export function masterClock(
  phaseOffsetSec = 0,
  points: MixtapeBpmPoint[] = mixtapeGlobalTempoEnvelope.value
) {
  if (points.length < 2) return null
  return beatClock(
    createMixtapeMasterGrid({
      points,
      fallbackBpm: points[0].bpm,
      phaseOffsetSec
    }),
    0
  )
}

export function visibleStudioBars(
  clock: NonNullable<ReturnType<typeof masterClock>>,
  scale: number,
  scrollLeft: number,
  width: number,
  duration: number
) {
  if (!(width > 0 && scale > 0 && duration > 0)) return []
  const start = Math.max(0, (scrollLeft - TIMELINE_SIDE_PADDING_PX) / scale)
  const end = Math.min(duration, (scrollLeft + width - TIMELINE_SIDE_PADDING_PX) / scale)
  if (end <= start) return []
  const first = Math.max(0, clock.beatAt(start) / 4)
  const last = clock.beatAt(end) / 4
  // Use whole groups of bars, keeping their numbers stable while panning.
  const barsPerLabel = ((last - first) * 48) / ((end - start) * scale)
  const step = 2 ** Math.ceil(Math.log2(Math.max(1, barsPerLabel)))
  const ticks = []
  let previousX = -Infinity
  for (let bar = Math.ceil((first - 1e-7) / step) * step; bar <= last + 1e-7; bar += step) {
    const sec = clock.timeAt(bar * 4)
    const x = TIMELINE_SIDE_PADDING_PX + sec * scale - scrollLeft
    if (x - previousX < 28) continue
    const align =
      x < 15 ? ('start' as const) : x > width - 15 ? ('end' as const) : ('center' as const)
    ticks.push({ sec, left: x + 'px', label: String(bar + 1), align })
    previousX = x
  }
  return ticks
}

function clipClock(
  item: Pick<TimelineTrackLayout, 'track' | 'startSec'>,
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  const snapshot = buildTrackRuntimeTempoSnapshot({
    track: item.track,
    sourceDurationSec: sourceDurationOf(item.track)
  })
  return beatClock(
    createMixtapeMasterGrid({
      points: snapshot.timeMap.renderPoints,
      fallbackBpm: snapshot.baseBpm
    }),
    item.startSec
  )
}

export function transitionMusicalClock(
  item: Pick<TimelineTrackLayout, 'track' | 'startSec'>,
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  return masterClock() ?? clipClock(item, sourceDurationOf)
}

export function transitionBeatClock(
  item: TimelineTrackLayout,
  sec: number,
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  const clock = transitionMusicalClock(item, sourceDurationOf)
  const beat = clock.beatAt(sec)
  return (offset: number) => clock.timeAt(beat + offset)
}

export function resolveTrackEchoTiming(
  track: MixtapeTrack,
  startSec: number,
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  if (!track.echoOuts?.length) return []
  const clock = masterClock() ?? clipClock({ track, startSec }, sourceDurationOf)
  return track.echoOuts.map((range) => {
    const cut = startSec + range.startSec
    const beatSec = cut - clock.timeAt(clock.beatAt(cut) - 1)
    return { ...range, beatSec }
  })
}

export function createTimelineBeatSeek(
  layout: TimelineTrackLayout[],
  durationOf: (track: MixtapeTrack) => number,
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  const master = masterClock()
  if (master) return (sec: number, beats: number) => master.timeAt(master.beatAt(sec) + beats)

  // Without a project tempo, follow the earliest active clip through an overlap.
  // Extend its final tempo through silence until the next clip takes over.
  const segments: { start: number; beat: number; clock: ReturnType<typeof beatClock> }[] = []
  let previousEnd = -Infinity
  for (const item of [...layout].sort(
    (a, b) => a.startSec - b.startSec || a.laneIndex - b.laneIndex
  )) {
    const end = item.startSec + durationOf(item.track)
    if (end <= previousEnd || !(end > item.startSec)) continue
    const start = Math.max(previousEnd, item.startSec)
    const prev = segments.at(-1)
    const beat = prev ? prev.beat + prev.clock.beatAt(start) - prev.clock.beatAt(prev.start) : 0
    segments.push({ start, beat, clock: clipClock(item, sourceDurationOf) })
    previousEnd = end
  }
  const first = segments[0]
  const latestFirst = segments.reverse()
  return (sec: number, beats: number) => {
    if (!first) return sec
    const from = latestFirst.find((segment) => segment.start <= sec) ?? first
    const beat = from.beat + from.clock.beatAt(sec) - from.clock.beatAt(from.start) + beats
    const to = latestFirst.find((segment) => segment.beat <= beat) ?? first
    return to.clock.timeAt(to.clock.beatAt(to.start) + beat - to.beat)
  }
}

export function sampleEchoBeatSec(end: number, bpm: number | undefined) {
  const clock = masterClock()
  return clock ? end - clock.timeAt(clock.beatAt(end) - 1) : 60 / (bpm && bpm > 0 ? bpm : 120)
}

export function snapToMixtapeMasterBeat(sec: number) {
  const clock = masterClock(mixtapeGlobalTempoPhaseOffsetSec.value)
  return clock ? clock.timeAt(Math.round(clock.beatAt(sec))) : sec
}

export function stepMixtapeMasterBeats(sec: number, deltaBeats: number, fallbackBpm = 120) {
  const clock = masterClock(mixtapeGlobalTempoPhaseOffsetSec.value)
  if (clock) return Math.max(0, clock.timeAt(Math.round(clock.beatAt(sec)) + deltaBeats))
  const beatSec = 60 / (fallbackBpm > 0 ? fallbackBpm : 120)
  return Math.max(0, sec + deltaBeats * beatSec)
}
