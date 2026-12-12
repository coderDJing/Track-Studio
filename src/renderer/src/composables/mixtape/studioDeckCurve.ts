import { buildFlatMixEnvelope, normalizeMixEnvelopePoints } from './gainEnvelope'
import type { RecordedParam } from './studioAutomationTake'
import type { MixtapeGainPoint } from './types'

// A uniform lane controls the song level. For shaped automation, adjust only the
// point under the playhead, retaining the rest of the curve and any jump pair.
export function adjustDeckCurve(
  param: RecordedParam,
  before: MixtapeGainPoint[],
  duration: number,
  position: number,
  gain: number
) {
  const points = normalizeMixEnvelopePoints(param, before, duration)
  const value = Number(gain.toFixed(6))
  if (points.length <= 2 && points.every((p) => p.gain === points[0].gain)) {
    return value === 1 ? [] : buildFlatMixEnvelope(param, duration, value)
  }
  const sec = Number(Math.max(0, Math.min(duration, position)).toFixed(4))
  let index = points.length - 1
  while (index >= 0 && points[index].sec > sec + 0.0001) index--
  if (index >= 0 && Math.abs(points[index].sec - sec) <= 0.0001) {
    if (index > 0 && index < points.length - 1 && points[index - 1].sec === points[index].sec)
      index--
    points[index] = { ...points[index], gain: value }
  } else {
    points.splice(index + 1, 0, { sec, gain: value })
  }
  return points
}
