import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, normalizeMixEnvelopePoints } from './gainEnvelope'
import { curveWindows } from './transitionCurveWindow'
import type { HandoffLane, TransitionRange } from './transitionPresets'
import type { MixtapeGainPoint, TimelineTrackLayout } from './types'

type Side = {
  item: TimelineTrackLayout
  duration: number
  cuts?: TimelineTrackLayout['track']['studioCuts']
}
export type ComparisonEdit = {
  track: TimelineTrackLayout['track']
  duration: number
  before: MixtapeGainPoint[]
  after: MixtapeGainPoint[]
}

function switches(side: Side, lane: HandoffLane, range: TransitionRange) {
  const { item, duration } = side
  const points = normalizeMixEnvelopePoints(
    lane,
    item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[lane]],
    duration
  )
  return curveWindows(item.track, item.startSec, duration, range, side.cuts).flatMap((span) => {
    const offset = span.begin - span.start
    return points.flatMap((left, i) => {
      const right = points[i + 1]
      if (
        !points[i - 1] ||
        !points[i + 2] ||
        !right ||
        left.sec !== right.sec ||
        left.gain === right.gain ||
        left.sec <= span.start ||
        left.sec >= span.end ||
        points[i - 1]?.sec === left.sec ||
        points[i + 2]?.sec === left.sec
      )
        return []
      return [
        {
          side,
          points,
          i,
          time: left.sec + offset,
          rising: right.gain > left.gain,
          min: Math.max(span.start, points[i - 1].sec) + offset + 0.0002,
          max: Math.min(span.end, points[i + 2].sec) + offset - 0.0002
        }
      ]
    })
  })
}

export function pairedCurveSwitches(sides: Side[], lane: HandoffLane, range: TransitionRange) {
  if (sides.length !== 2) return []
  const other = switches(sides[1], lane, range)
  return switches(sides[0], lane, range).flatMap((a) => {
    const b = other.find((b) => Math.abs(a.time - b.time) <= 0.0002 && a.rising !== b.rising)
    if (!b) return []
    const min = Math.max(a.min, b.min),
      max = Math.min(a.max, b.max)
    return min < max ? [{ lane, time: a.time, min, max, cuts: [a, b] }] : []
  })
}
export type PairedSwitch = ReturnType<typeof pairedCurveSwitches>[number]

export function moveCurveSwitch(pair: PairedSwitch, time: number): ComparisonEdit[] {
  const target = Math.max(pair.min, Math.min(time, pair.max))
  return pair.cuts.map(({ side, points, i, time: original }) => {
    const sec = Number((points[i].sec + target - original).toFixed(4))
    return {
      track: side.item.track,
      duration: side.duration,
      before: points,
      after: points.map((p, index) => (index === i || index === i + 1 ? { ...p, sec } : p))
    }
  })
}
