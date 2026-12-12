import {
  normalizeMixEnvelopePoints,
  clampMixEnvelopeGain,
  mapMixEnvelopeGainToYPercent,
  mapMixEnvelopeYPercentToGain
} from './gainEnvelope'
import { replaceEnvelopeRange } from './gainEnvelopeEditing'
import type { MixtapeGainPoint } from './types'

export type RecordedParam = 'volume' | 'low' | 'mid' | 'high'
export function recordedKnobGain(param: RecordedParam, value: number) {
  return param === 'volume'
    ? clampMixEnvelopeGain(param, Math.max(0.0001, value))
    : mapMixEnvelopeYPercentToGain(param, 100 * (1 - value))
}
export function recordedKnobValue(param: RecordedParam, gain: number) {
  return param === 'volume' ? gain : 1 - mapMixEnvelopeGainToYPercent(param, gain) / 100
}
export function createRecordedLane(
  param: RecordedParam,
  before: MixtapeGainPoint[],
  duration: number
) {
  let base = normalizeMixEnvelopePoints(param, before, duration)
  let points: MixtapeGainPoint[] = []
  let lastSec = 0
  let section = ''
  const round = (sec: number) => Math.min(duration, Math.max(0, Number(sec.toFixed(4))))
  function curve(end = lastSec) {
    if (!points.length) return base
    const first = points[0],
      last = points[points.length - 1]
    const right = round(Math.max(first.sec + 0.001, end))
    const replacement = last.sec < right ? [...points, { sec: right, gain: last.gain }] : points
    return replaceEnvelopeRange(param, base, first.sec, right, replacement, duration)
  }
  function release() {
    if (points.length) base = curve()
    points = []
  }
  function advance(sec: number, part: string) {
    if (points.length && (sec < lastSec - 0.001 || part !== section)) release()
    lastSec = round(sec)
    section = part
  }
  function set(sec: number, gain: number, part: string) {
    advance(sec, part)
    const point = { sec: lastSec, gain: Number(clampMixEnvelopeGain(param, gain).toFixed(6)) }
    const last = points.at(-1)
    if (!last) {
      points.push(point)
      return
    }
    if (last.gain === point.gain) return
    if (lastSec === last.sec) {
      last.gain = point.gain
      return
    }
    // A stationary knob holds its value until the next movement.
    if (lastSec - last.sec > 0.15) points.push({ sec: round(lastSec - 0.015), gain: last.gain })
    else if (points.length > 1) {
      const bucket = (time: number) => Math.floor((time - points[0].sec) * 32)
      if (bucket(last.sec) === bucket(lastSec)) {
        points[points.length - 1] = point
        return
      }
    }
    points.push(point)
  }
  return {
    advance,
    set,
    curve,
    release,
    get held() {
      return points.length > 0
    }
  }
}
