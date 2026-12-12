import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { replaceEnvelopeRange, sliceEnvelope } from './gainEnvelopeEditing'
import type { MixtapeGainPoint, MixtapeTrack } from './types'
import type { HandoffLane, TransitionRange } from './transitionPresets'

export function curveWindows(
  track: MixtapeTrack,
  origin: number,
  duration: number,
  range: TransitionRange,
  cuts?: MixtapeTrack['studioCuts']
) {
  return buildMixtapeTrackLoopSections(
    duration,
    track.loopSegments ?? track.loopSegment,
    cuts
  ).flatMap((section) => {
    const begin = Math.max(range.start, origin + section.displayStartSec)
    const finish = Math.min(range.end, origin + section.displayEndSec)
    if (finish - begin < 0.0002) return []
    const offset = origin + section.displayStartSec - section.baseStartSec
    return [
      {
        begin,
        finish,
        start: Number((begin - offset).toFixed(4)),
        end: Number((finish - offset).toFixed(4))
      }
    ]
  })
}
export type CurveWindow = ReturnType<typeof curveWindows>[number]

// At a vertical step, the cropped left edge takes the value on its right; the right edge does the reverse.
export function windowPoints(param: HandoffLane, points: MixtapeGainPoint[], w: CurveWindow) {
  return sliceEnvelope(param, points, w.start, w.end)
}
export function commitWindowPoints(
  param: HandoffLane | 'volume',
  points: MixtapeGainPoint[],
  w: CurveWindow,
  inside: MixtapeGainPoint[],
  duration: number
) {
  const result = replaceEnvelopeRange(param, points, w.start, w.end, inside, duration)
  return result.filter((point, index) => {
    if (point.sec !== w.start && point.sec !== w.end) return true
    const next = result[index + 1]
    return point.sec !== next?.sec || point.gain !== next.gain
  })
}
