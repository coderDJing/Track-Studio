import { normalizeMixEnvelopePoints, sampleMixEnvelopeAtSec } from './gainEnvelope'
import { splitEnvelopeAt } from './gainEnvelopeEditing'
import {
  clubCraftBandCrossfade,
  clubCraftVolumeCrossfade,
  projectClubCraftCurve,
  type PresetBeatClock
} from './clubCraftTransitionPresets'
import type { MixtapeWaveformStemId, MixtapeGainPoint } from './types'

export type HandoffLane = MixtapeWaveformStemId | 'low' | 'mid' | 'high'
export type HandoffStyle = 'cut' | 'crossfade' | 'twoBars' | 'hold' | 'off'
export type TransitionPreset =
  | 'filter'
  | import('@shared/mixtapeEchoOut').ExitEffect
  | 'crossfade'
  | 'cut'
  | 'low'
  | 'mid'
  | 'high'
  | 'vocal'
  | 'bass'
  | 'inst'
  | 'drums'
export type TransitionRange = { start: number; end: number }
export type TransitionPair = TransitionRange & {
  outgoing: string
  incoming: string
  overlap?: TransitionRange
  pivot: number
  filterBar?: TransitionRange
  echoPivot?: number
  echoBeatSec?: number
  fadeStart: number
  fadeEnd: number
  beatClock?: PresetBeatClock
}

// An audition can cover only part of a handoff. Preserve the fade timing and
// carry silence to the clip edge when that edge belongs to this overlap.
export function presetEnvelope(
  preset: 'crossfade' | 'cut' | 'low' | 'mid' | 'high',
  target: TransitionPair,
  outgoing: boolean,
  trackStart: number,
  duration: number,
  points: MixtapeGainPoint[],
  lane?: HandoffLane,
  style?: HandoffStyle
) {
  const param = lane ?? (preset === 'crossfade' || preset === 'cut' ? 'volume' : preset)
  let curve: MixtapeGainPoint[]
  if (style === 'hold' || style === 'off') {
    const gain = style === 'hold' ? 1 : 0
    curve = [
      { sec: target.start, gain },
      { sec: target.end, gain }
    ]
  } else if (preset === 'cut') {
    const from = outgoing ? 1 : 0
    curve = [
      { sec: target.start, gain: from },
      { sec: target.pivot, gain: from },
      { sec: target.pivot, gain: 1 - from },
      { sec: target.end, gain: 1 - from }
    ]
  } else if (style === 'twoBars') {
    // FRKB's two-bar shortcut retains its equal-power taper.
    curve = Array.from({ length: 9 }, (_, i) => ({
      sec: target.fadeStart + ((target.fadeEnd - target.fadeStart) * i) / 8,
      gain: Math.sin(((outgoing ? 8 - i : i) * Math.PI) / 16)
    }))
  } else {
    const eq = param === 'low' || param === 'mid' || param === 'high'
    curve = projectClubCraftCurve(
      param,
      param === 'volume'
        ? clubCraftVolumeCrossfade(outgoing)
        : clubCraftBandCrossfade(eq, outgoing),
      target,
      target.beatClock
    )
  }
  return applyTransitionCurve({
    param,
    target,
    outgoing,
    trackStart,
    duration,
    points,
    curve,
    absoluteLevel: lane !== undefined,
    carryToClipEdge:
      style !== 'hold' && style !== 'off' && (preset !== 'cut' || lane !== undefined),
    hardCut: preset === 'cut'
  })
}

export function applyTransitionCurve({
  param,
  target,
  outgoing,
  trackStart,
  duration,
  points,
  curve,
  absoluteLevel = false,
  carryToClipEdge = true,
  hardCut = false
}: {
  param: HandoffLane | 'volume'
  target: TransitionPair
  outgoing: boolean
  trackStart: number
  duration: number
  points: MixtapeGainPoint[]
  curve: MixtapeGainPoint[]
  absoluteLevel?: boolean
  carryToClipEdge?: boolean
  hardCut?: boolean
}) {
  const local = (sec: number) =>
    Number(Math.min(duration, Math.max(0, sec - trackStart)).toFixed(4))
  const overlap = carryToClipEdge ? target.overlap : undefined
  const clipEnd = Number(duration.toFixed(4))
  const start =
    !outgoing && overlap && Math.abs(overlap.start - trackStart) < 0.0002 ? 0 : local(target.start)
  const end =
    outgoing && overlap && Math.abs(overlap.end - (trackStart + duration)) < 0.0002
      ? clipEnd
      : local(target.end)
  if (end <= start || !curve.length) return points
  const left =
    points.find((p) => p.sec === start)?.gain ?? sampleMixEnvelopeAtSec(param, points, start)
  const right =
    points.filter((p) => p.sec === end).at(-1)?.gain ?? sampleMixEnvelopeAtSec(param, points, end)
  // Retain the level at which each track enters or leaves the transition.
  const top = absoluteLevel ? 1 : outgoing ? left : right
  const inside: MixtapeGainPoint[] = curve.map(({ sec, gain }) => ({
    sec: local(sec),
    gain: Math.max(0.0001, top * gain)
  }))
  const from = inside[0].gain
  const last = inside[inside.length - 1]
  const to = last.gain
  if (inside[0].sec > start) inside.unshift({ sec: start, gain: from })
  if (last.sec < end) inside.push({ sec: end, gain: to })
  // A clip can still be in use on the other side (for example, in a
  // three-track overlap). Reconnect to its existing automation inside this edit.
  if (start > 0 && left !== from) {
    if (overlap && (!hardCut || !outgoing))
      inside[0].sec += Math.min(0.05, (inside[1].sec - start) / 2)
    inside.unshift({ sec: start, gain: left })
  }
  if (end < clipEnd && right !== to) {
    if (overlap && (!hardCut || outgoing))
      inside[inside.length - 1].sec -= Math.min(0.05, (end - inside[inside.length - 2].sec) / 2)
    inside.push({ sec: end, gain: right })
  }
  const split = splitEnvelopeAt(splitEnvelopeAt(points, start), end)
  const rightBend = split.filter((point) => point.sec === end).at(-1)?.bend
  if (end < clipEnd && rightBend !== undefined) inside[inside.length - 1].bend = rightBend
  return normalizeMixEnvelopePoints(
    param,
    [...split.filter((p) => p.sec < start), ...inside, ...split.filter((p) => p.sec > end)],
    duration
  )
}

// Select the full bar under the pointer, or the nearest full bar in this audition range.
export function filterBarAt(
  downbeats: number[],
  range: TransitionRange,
  time: number,
  fourBeatsAfter: (sec: number) => number
) {
  let closest: TransitionRange | undefined
  let distance = Infinity
  for (const start of downbeats) {
    if (start < range.start - 0.0002 || start >= range.end) continue
    const end = fourBeatsAfter(start)
    if (end <= start || end > range.end + 0.0002) continue
    if (time >= start && time < end) return { start, end }
    const gap = Math.max(start - time, time - end, 0)
    if (gap < distance) {
      distance = gap
      closest = { start, end }
    }
  }
  return closest
}
