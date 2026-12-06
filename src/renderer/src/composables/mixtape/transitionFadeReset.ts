import { normalizeMixEnvelopePoints } from './gainEnvelope'
import { boundaryGain, splitEnvelopeAt } from './gainEnvelopeEditing'
import type { HandoffLane, TransitionRange } from './transitionPresets'
import type { MixtapeGainPoint } from './types'

export type TransitionFadeParam = HandoffLane | 'volume'

export function resetTransitionEnvelope(
  param: TransitionFadeParam,
  overlap: TransitionRange,
  trackStart: number,
  duration: number,
  points: MixtapeGainPoint[]
) {
  const round = (sec: number) => Number(sec.toFixed(4))
  const start = round(Math.max(0, overlap.start - trackStart))
  const reachesClipEnd = overlap.end - trackStart >= duration - 0.0002
  const end = reachesClipEnd ? duration : round(overlap.end - trackStart)
  if (end - start < 0.0002) return points

  if (
    boundaryGain(param, points, start, 'right') === 1 &&
    boundaryGain(param, points, end, 'left') === 1 &&
    !points.some((point) => point.sec > start && point.sec < end && point.gain !== 1)
  )
    return points

  const left = start > 0 ? boundaryGain(param, points, start, 'left') : 1
  const right = reachesClipEnd ? 1 : boundaryGain(param, points, end, 'right')
  // Reconnect to automation on either side without creating a sudden gain step.
  const ramp = Math.min(0.05, (end - start) / 4)
  const split = splitEnvelopeAt(splitEnvelopeAt(points, start), end)
  const rightEdge = split.filter((point) => point.sec === end).at(-1)
  return normalizeMixEnvelopePoints(
    param,
    [
      ...split.filter((point) => point.sec < start),
      { sec: start, gain: left },
      ...(left === 1 ? [] : [{ sec: round(start + ramp), gain: 1 }]),
      ...(right === 1 ? [] : [{ sec: round(end - ramp), gain: 1 }]),
      { ...(reachesClipEnd ? undefined : rightEdge), sec: end, gain: right },
      ...split.filter((point) => point.sec > end)
    ],
    duration
  )
}
