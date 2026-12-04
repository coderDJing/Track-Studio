import { normalizeMixEnvelopePoints, sampleMixEnvelopeAtSec } from './gainEnvelope'
import type { MixtapeWaveformStemId, MixtapeGainPoint } from './types'

export type HandoffLane = MixtapeWaveformStemId | 'low' | 'mid' | 'high'
export type TransitionFade = HandoffLane | 'crossfade'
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
  const local = (sec: number) =>
    Number(Math.min(duration, Math.max(0, sec - trackStart)).toFixed(4))
  const transfersLevel =
    style !== 'hold' && style !== 'off' && (preset !== 'cut' || lane !== undefined)
  const overlap = transfersLevel ? target.overlap : undefined
  const clipEnd = Number(duration.toFixed(4))
  const start =
    !outgoing && overlap && Math.abs(overlap.start - trackStart) < 0.0002 ? 0 : local(target.start)
  const end =
    outgoing && overlap && Math.abs(overlap.end - (trackStart + duration)) < 0.0002
      ? clipEnd
      : local(target.end)
  const left =
    points.find((p) => p.sec === start)?.gain ?? sampleMixEnvelopeAtSec(param, points, start)
  const right =
    points.filter((p) => p.sec === end).at(-1)?.gain ?? sampleMixEnvelopeAtSec(param, points, end)
  // Retain the level at which each track enters or leaves the transition.
  const top = lane ? 1 : outgoing ? left : right
  const quiet = Math.min(0.0001, top)
  const from = style === 'hold' ? 1 : style === 'off' ? quiet : outgoing ? top : quiet
  const to = style === 'hold' || style === 'off' ? from : outgoing ? quiet : top
  const inside = [{ sec: start, gain: from }]
  if (preset === 'cut') {
    inside.push({ sec: local(target.pivot), gain: from }, { sec: local(target.pivot), gain: to })
  } else if (preset !== 'crossfade') {
    if (local(target.fadeStart) > start) inside.push({ sec: local(target.fadeStart), gain: from })
    if (local(target.fadeEnd) < end) inside.push({ sec: local(target.fadeEnd), gain: to })
  } else {
    const leftEdge = style === 'twoBars' ? target.fadeStart : target.start
    const rightEdge = style === 'twoBars' ? target.fadeEnd : target.end
    if (local(leftEdge) > start) inside.push({ sec: local(leftEdge), gain: from })
    // Eight editable segments approximate an equal-power crossfade.
    for (let i = 1; i < 8; i++) {
      const phase = ((outgoing ? 8 - i : i) * Math.PI) / 16
      inside.push({
        sec: local(leftEdge + ((rightEdge - leftEdge) * i) / 8),
        gain: Math.max(quiet, top * Math.sin(phase))
      })
    }
    if (local(rightEdge) < end) inside.push({ sec: local(rightEdge), gain: to })
  }
  inside.push({ sec: end, gain: to })
  // A clip can still be in use on the other side (for example, in a
  // three-track overlap). Reconnect to its existing automation inside this edit.
  if (start > 0 && left !== from) {
    if (overlap && (preset !== 'cut' || !outgoing))
      inside[0].sec += Math.min(0.05, (inside[1].sec - start) / 2)
    inside.unshift({ sec: start, gain: left })
  }
  if (end < clipEnd && right !== to) {
    if (overlap && (preset !== 'cut' || outgoing))
      inside[inside.length - 1].sec -= Math.min(0.05, (end - inside[inside.length - 2].sec) / 2)
    inside.push({ sec: end, gain: right })
  }
  return normalizeMixEnvelopePoints(
    param,
    [...points.filter((p) => p.sec < start), ...inside, ...points.filter((p) => p.sec > end)],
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
