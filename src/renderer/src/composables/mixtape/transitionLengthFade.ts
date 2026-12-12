import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { boundaryGain, sliceEnvelope, cloneEnvelope } from './gainEnvelopeEditing'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, normalizeMixEnvelopePoints } from './gainEnvelope'
import { commitWindowPoints, curveWindows, type CurveWindow } from './transitionCurveWindow'
import type { TransitionRange } from './transitionPresets'
import type { MixtapeTrack, MixtapeGainPoint } from './types'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'

export const overlapFades = ['equalPower', 'linear', 'smooth', 'keep'] as const
export type OverlapFade = (typeof overlapFades)[number]
export type TransitionSideClock = {
  start: number
  base: number
  duration: number
  cuts?: MixtapeTrack['studioCuts']
}
export type OverlapPreview = {
  reason?: 'current' | 'locked' | 'space' | 'curve'
  start?: number
  end?: number
}

export function overlapFadeGain(shape: Exclude<OverlapFade, 'keep'>, progress: number) {
  if (shape === 'linear') return progress
  if (shape === 'smooth') return progress * progress * (3 - 2 * progress)
  return Math.sin((progress * Math.PI) / 2)
}

// Keep the volume outside the handoff, including vertical steps and bent automation.
export function replaceOverlapFade(
  track: MixtapeTrack,
  clock: TransitionSideClock,
  span: TransitionRange,
  outgoing: boolean,
  shape: Exclude<OverlapFade, 'keep'>,
  edits: AutomationChange[]
): boolean {
  return replaceOverlapLane(
    track,
    clock,
    span,
    outgoing,
    'volume',
    (level) => fadePoints(shape, span, outgoing, level),
    edits
  )
}

export type QuickLane = 'volume' | 'low' | 'mid' | 'high'
export function fadePoints(
  shape: Exclude<OverlapFade, 'keep'>,
  span: TransitionRange,
  outgoing: boolean,
  level: number,
  strength = 100
) {
  const count = shape === 'linear' && strength === 100 ? 1 : 16
  return Array.from({ length: count + 1 }, (_, i) => ({
    sec: span.start + ((span.end - span.start) * i) / count,
    gain: Math.max(
      0.0001,
      level *
        overlapFadeGain(
          shape,
          Math.min(1, ((outgoing ? 1 - i / count : i / count) * 100) / strength)
        )
    )
  }))
}
// Envelope points are stored on a 0.1 ms source clock, including the two handoff edges.
export function projectOverlapWindow(
  param: QuickLane,
  points: MixtapeGainPoint[],
  window: CurveWindow
) {
  const slice = sliceEnvelope(param, points, window.begin, window.finish)
  return slice.map((point, index) => ({
    ...point,
    sec:
      index === 0
        ? window.start
        : index === slice.length - 1
          ? window.end
          : Number((point.sec - window.begin + window.start).toFixed(4))
  }))
}
export function replaceOverlapLane(
  track: MixtapeTrack,
  clock: TransitionSideClock,
  span: TransitionRange,
  outgoing: boolean,
  param: QuickLane,
  curve: (level: number) => MixtapeGainPoint[],
  edits: AutomationChange[]
) {
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
  const windows = curveWindows(track, clock.start, clock.base, span, clock.cuts)
  if (!windows.length) return false
  const oldIndex = edits.findIndex((e) => e.field === field && e.id === track.id)
  const before = cloneEnvelope(track[field] ?? [])
  const source = normalizeMixEnvelopePoints(
    param,
    oldIndex < 0 ? before : edits[oldIndex].after,
    clock.base
  )
  const edge = outgoing ? windows[0].start : windows[windows.length - 1].end
  const level = boundaryGain(param, source, edge, outgoing ? 'left' : 'right')
  const points = curve(level)
  const sections = buildMixtapeTrackLoopSections(
    clock.base,
    track.loopSegments ?? track.loopSegment,
    clock.cuts
  )
  const audibleEnd = outgoing
    ? span.end - clock.start
    : Math.min(clock.duration, track.mixOutSec ?? Infinity)
  let next: MixtapeGainPoint[] = source
  for (const w of windows) {
    // Source automation is shared by repeats. A fade must not rewrite another audible occurrence.
    if (
      sections.some((s) => {
        const otherOffset = clock.start + s.displayStartSec - s.baseStartSec
        return (
          Math.abs(otherOffset - (w.begin - w.start)) > 0.0002 &&
          Math.min(w.end, s.baseEndSec, s.baseStartSec + audibleEnd - s.displayStartSec) >
            Math.max(w.start, s.baseStartSec) + 0.0002
        )
      })
    )
      return false
    const slice = projectOverlapWindow(param, points, w)
    next = commitWindowPoints(param, next, w, slice, clock.base)
  }
  next = normalizeMixEnvelopePoints(param, next, clock.base)
  if (oldIndex >= 0) edits.splice(oldIndex, 1)
  if (JSON.stringify(before) !== JSON.stringify(next))
    edits.push({ id: track.id, field, before, after: next })
  return true
}
