import { SAMPLE_MIN_LENGTH, roundSampleSec as round } from '@shared/mixtapeSampleClips'
import type { TrackSplit } from '@shared/mixtapeTrackSplits'
import { GRID_BEAT_LINE_ZOOM } from './constants'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createTrackTimeMap } from './trackTimeMapFactory'
import type { TimelineTrackLayout } from './types'

export type VisibleSplit = { point: TrackSplit; sec: number }
export type SplitSpan = { start: number; end: number }
const eps = 0.0001
export function splitSpan(
  points: VisibleSplit[],
  duration: number,
  at: number,
  left = false
): SplitSpan | undefined {
  if (!points.length || !Number.isFinite(at) || at < 0 || at > duration) return
  let start = 0
  for (const { sec } of points) {
    if (left ? sec >= at - eps : sec > at + eps) return { start, end: sec }
    start = sec
  }
  return { start, end: duration }
}

export function resolveSplitRow(
  rows: TimelineTrackLayout[],
  selection: ReadonlySet<string>,
  at: number,
  duration: (item: TimelineTrackLayout) => number
) {
  const active = rows.filter((row) => row.startSec <= at && at < row.startSec + duration(row))
  if (active.length === 1) return active[0]
  const picked = active.filter((row) => selection.has(row.track.id))
  return picked.length === 1 ? picked[0] : undefined
}

export function splitMap(item: TimelineTrackLayout, sourceDurationSec: number) {
  const runtime = buildTrackRuntimeTempoSnapshot({
    track: { ...item.track, startSec: item.startSec },
    sourceDurationSec,
    zoom: GRID_BEAT_LINE_ZOOM
  })
  return splitClock(runtime)
}

export function splitClock(runtime: ReturnType<typeof buildTrackRuntimeTempoSnapshot>) {
  const input = runtime.timeMapInput
  const sections = buildMixtapeTrackLoopSections(
    runtime.baseDurationSec,
    input.loopSegments ?? input.loopSegment,
    input.localCuts
  )
  const base = createTrackTimeMap({
    ...input,
    loopSegments: undefined,
    loopSegment: undefined,
    localCuts: undefined
  })
  const duration = runtime.durationSec
  const inside = (at: number) =>
    at >= SAMPLE_MIN_LENGTH - eps && at <= duration - SAMPLE_MIN_LENGTH + eps
  function display(points: TrackSplit[] | undefined): VisibleSplit[] {
    const visible: VisibleSplit[] = []
    for (const point of points ?? []) {
      const local = base.mapSourceToLocal(point.sourceSec)
      const section = sections.find(
        (s) =>
          s.repeatIndex === point.pass &&
          local >= s.baseStartSec - eps &&
          local < s.baseEndSec - eps
      )
      if (!section) continue
      const sec = round(section.displayStartSec + local - section.baseStartSec)
      if (inside(sec)) visible.push({ point, sec })
    }
    return visible.sort((a, b) => a.sec - b.sec)
  }
  function snap(at: number, free = false) {
    if (!Number.isFinite(at) || at < 0 || at >= duration) return
    const section = sections.find((s) => at >= s.displayStartSec && at < s.displayEndSec)
    if (!section) return
    let best: number | undefined
    if (free) {
      best = at
    } else {
      for (const { sec } of runtime.visibleGridLines) {
        if (sec < section.displayStartSec - eps || sec >= section.displayEndSec - eps) continue
        if (best === undefined || Math.abs(sec - at) < Math.abs(best - at)) best = sec
      }
    }
    if (best === undefined || !inside(best)) return
    const sourceSec = round(
      base.mapLocalToSource(section.baseStartSec + best - section.displayStartSec)
    )
    if (!(sourceSec > 0)) return
    return { sec: round(best), point: { sourceSec, pass: section.repeatIndex } }
  }
  return { display, snap, duration }
}
