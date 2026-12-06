import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM } from './gainEnvelope'
import type { MixtapeWaveformStemId, MixtapeGainPoint, TimelineTrackLayout } from './types'
import { STEM_SEGMENT_MUTE_THRESHOLD } from './gainEnvelopeStemSegments'

// Persisted envelope times are rounded to 0.1 ms in each track's local clock.
const TIME_EPSILON = 0.0002

type StemCut = {
  item: TimelineTrackLayout
  points: MixtapeGainPoint[]
  index: number
  ordinal: number
  duration: number
  time: number
  opening: boolean
  min: number
  max: number
}

export type StemHandoff = {
  stem: MixtapeWaveformStemId
  key: string
  outgoing: StemCut
  incoming: StemCut
  min: number
  max: number
}

const trackCuts = (
  stem: MixtapeWaveformStemId,
  item: TimelineTrackLayout,
  duration: number
): StemCut[] => {
  const points = item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]]
  if (!points || !duration) return []
  const cuts: StemCut[] = []
  for (let i = 1; i + 2 < points.length; i++) {
    const left = points[i]
    const right = points[i + 1]
    if (left.sec !== right.sec || left.sec <= 0 || left.sec >= duration) continue
    // A linked handoff needs an actual mute on one side, not just a gain change.
    if (
      Math.min(left.gain, right.gain) > 0.0001 ||
      Math.max(left.gain, right.gain) <= STEM_SEGMENT_MUTE_THRESHOLD
    )
      continue
    let prev = i - 1
    let next = i + 2
    // Segment painting may have emitted redundant points inside a flat muted run.
    while (prev > 0 && points[prev].gain === left.gain && points[prev - 1].gain === left.gain)
      prev--
    while (
      next + 1 < points.length &&
      points[next].gain === right.gain &&
      points[next + 1].gain === right.gain
    )
      next++
    cuts.push({
      item,
      points,
      index: i,
      ordinal: cuts.length,
      duration,
      time: item.startSec + left.sec,
      opening: left.gain < right.gain,
      min: item.startSec + Math.max(0, points[prev].sec) + TIME_EPSILON,
      max: item.startSec + Math.min(duration, points[next].sec) - TIME_EPSILON
    })
  }
  return cuts
}

export const findStemHandoffs = (
  stem: MixtapeWaveformStemId,
  layout: TimelineTrackLayout[],
  durationOf: (item: TimelineTrackLayout) => number
) => {
  const cuts = layout
    .flatMap((item) => trackCuts(stem, item, durationOf(item)))
    .sort((a, b) => a.time - b.time)
  const pairs: StemHandoff[] = []
  let cursor = 0
  while (cursor < cuts.length) {
    const start = cursor
    const first = cuts[cursor++]
    while (cursor < cuts.length && cuts[cursor].time - first.time <= TIME_EPSILON) cursor++
    if (cursor - start !== 2) continue
    const second = cuts[start + 1]
    if (first.opening === second.opening || first.item.laneIndex === second.item.laneIndex) continue
    const [outgoing, incoming] = first.opening ? [second, first] : [first, second]
    pairs.push({
      stem,
      key: JSON.stringify([
        stem,
        outgoing.item.track.id,
        outgoing.ordinal,
        incoming.item.track.id,
        incoming.ordinal
      ]),
      outgoing,
      incoming,
      min: Math.max(first.min, second.min),
      max: Math.min(first.max, second.max)
    })
  }
  return pairs
}

export const moveStemCut = (cut: StemCut, time: number) => {
  const local = Number((time - cut.item.startSec).toFixed(4))
  const old = cut.points[cut.index].sec
  const lo = Math.min(old, local)
  const hi = Math.max(old, local)
  return cut.points.flatMap((p, index) => {
    if (index === cut.index || index === cut.index + 1) return [{ ...p, sec: local }]
    // The bounds prohibit crossing another edit. Only redundant plateau points can be swept.
    return p.sec >= lo && p.sec <= hi ? [] : [p]
  })
}
