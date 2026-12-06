import type { StemHandoff } from './stemHandoff'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, STEM_PARAM_LABEL_KEY } from './gainEnvelope'
import type { MixtapeGainPoint, TimelineTrackLayout } from './types'

const TIME_EPSILON = 0.0002

export type HandoffEdge = 'start' | 'end'

export type BlendParam = 'low' | 'mid' | 'high' | 'volume'
export function isBlendParam(value: string): value is BlendParam {
  return value === 'low' || value === 'mid' || value === 'high' || value === 'volume'
}
export function isCurveHandoff(pair: CurveHandoff | StemHandoff): pair is CurveHandoff {
  return 'shrinkBy' in pair
}
export const HANDOFF_LABEL_KEYS = {
  ...STEM_PARAM_LABEL_KEY,
  low: 'mixtape.mixParamLow',
  mid: 'mixtape.mixParamMid',
  high: 'mixtape.mixParamHigh',
  volume: 'mixtape.mixParamVolume'
}
type LinkedFade = {
  item: TimelineTrackLayout
  points: MixtapeGainPoint[]
  first: number
  last: number
  ordinal: number
  duration: number
  start: number
  end: number
  time: number
  min: number
  max: number
  shrinkBy: number
  rising: boolean
}

export type CurveHandoff = {
  stem: BlendParam
  key: string
  outgoing: LinkedFade
  incoming: LinkedFade
  min: number
  max: number
  shrinkBy: number
}

function trackFades(param: BlendParam, item: TimelineTrackLayout, duration: number): LinkedFade[] {
  const points = item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]]
  if (!points || !(duration > 0)) return []
  const fades: LinkedFade[] = []
  for (let first = 0; first + 1 < points.length; first++) {
    const direction = Math.sign(points[first + 1].gain - points[first].gain)
    if (!direction || points[first + 1].sec <= points[first].sec) continue
    let last = first + 1
    while (
      last + 1 < points.length &&
      points[last + 1].sec > points[last].sec &&
      Math.sign(points[last + 1].gain - points[last].gain) === direction
    )
      last++
    const left = points[first]
    const right = points[last]
    const prev = points[first - 1]
    const next = points[last + 1]
    // Both shoulders must be flat so a move cannot reshape another automation segment.
    if ((!prev || prev.gain === left.gain) && (!next || next.gain === right.gain)) {
      const start = item.startSec + left.sec
      const end = item.startSec + right.sec
      const time = (start + end) / 2
      let shortestGap = right.sec - left.sec
      for (let i = first + 1; i <= last; i++) {
        shortestGap = Math.min(shortestGap, points[i].sec - points[i - 1].sec)
      }
      fades.push({
        item,
        points,
        first,
        last,
        ordinal: fades.length,
        duration,
        start,
        end,
        time,
        min:
          time + (prev && (first !== 1 || prev.sec !== 0) ? prev.sec + TIME_EPSILON : 0) - left.sec,
        max:
          time +
          (next && (last !== points.length - 2 || Math.abs(next.sec - duration) > TIME_EPSILON)
            ? next.sec - TIME_EPSILON
            : duration) -
          right.sec,
        shrinkBy: (end - start) * Math.max(0, 1 - TIME_EPSILON / shortestGap),
        rising: direction > 0
      })
    }
    first = last - 1
  }
  return fades
}

export function findCurveHandoffs(
  param: BlendParam,
  layout: TimelineTrackLayout[],
  durationOf: (item: TimelineTrackLayout) => number
): CurveHandoff[] {
  const fades = layout
    .flatMap((item) => trackFades(param, item, durationOf(item)))
    .sort((a, b) => a.start - b.start)
  const pairs: CurveHandoff[] = []
  for (let i = 0; i < fades.length; i++) {
    const outgoing = fades[i]
    if (outgoing.rising) continue
    const matches = [outgoing]
    for (const step of [-1, 1]) {
      for (let j = i + step; j >= 0 && j < fades.length; j += step) {
        const other = fades[j]
        if (Math.abs(other.start - outgoing.start) > TIME_EPSILON) break
        if (Math.abs(other.end - outgoing.end) <= TIME_EPSILON) matches.push(other)
      }
    }
    const incoming = matches[1]
    if (
      matches.length !== 2 ||
      !incoming.rising ||
      outgoing.item.laneIndex === incoming.item.laneIndex
    )
      continue
    const min = Math.max(outgoing.min, outgoing.time + (incoming.min - incoming.time))
    const max = Math.min(outgoing.max, outgoing.time + (incoming.max - incoming.time))
    const shrinkBy = Math.min(outgoing.shrinkBy, incoming.shrinkBy)
    if (max - min <= TIME_EPSILON && shrinkBy <= TIME_EPSILON) continue
    pairs.push({
      stem: param,
      key: JSON.stringify([
        param,
        outgoing.item.track.id,
        outgoing.ordinal,
        incoming.item.track.id,
        incoming.ordinal
      ]),
      outgoing,
      incoming,
      min,
      max,
      shrinkBy
    })
  }
  return pairs
}

export function handoffEdgeBounds(pair: CurveHandoff, edge: HandoffEdge) {
  const anchor = pair.outgoing[edge]
  return edge === 'start'
    ? { anchor, min: anchor + (pair.min - pair.outgoing.time), max: anchor + pair.shrinkBy }
    : { anchor, min: anchor - pair.shrinkBy, max: anchor + (pair.max - pair.outgoing.time) }
}

export function moveLinkedFade(
  fade: LinkedFade,
  delta: number,
  edge?: HandoffEdge
): MixtapeGainPoint[] {
  const start = fade.points[fade.first].sec
  const end = fade.points[fade.last].sec
  const points = fade.points.map((point, index) => {
    if (index < fade.first || index > fade.last) return point
    const progress = (point.sec - start) / (end - start)
    const weight = edge === 'start' ? 1 - progress : edge === 'end' ? progress : 1
    return { ...point, sec: Number((point.sec + delta * weight).toFixed(4)) }
  })
  // A fade can leave or reach a track edge. Keep a single endpoint at that edge.
  if (fade.first === 1 && points[0].sec === points[1].sec) points.shift()
  const lastIndex = points.length - 1
  if (fade.last === fade.points.length - 2 && points[lastIndex].sec === points[lastIndex - 1].sec)
    points.pop()
  if (points[0].sec > 0) points.unshift({ sec: 0, gain: points[0].gain })
  if (points[points.length - 1].sec < fade.duration - TIME_EPSILON)
    points.push({ sec: fade.duration, gain: points[points.length - 1].gain })
  return points
}
