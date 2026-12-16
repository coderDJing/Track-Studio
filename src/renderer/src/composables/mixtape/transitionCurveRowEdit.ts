import {
  clampMixEnvelopeGain,
  dbToLinearGain,
  linearGainToDb,
  mapMixEnvelopeGainToYPercent
} from './gainEnvelope'
import { clampEnvelopeValue, resolveEnvelopeDbLimits } from './gainEnvelopeEditing'
import type { MixtapeEnvelopeParamId, MixtapeGainPoint } from './types'

const MUTE_FLOOR_GAIN = 0.0001
const ZERO_DB_SNAP_EPSILON = 0.04

export function nudgeEnvelopeGainByDb(
  param: MixtapeEnvelopeParamId,
  gain: number,
  deltaDb: number
): number {
  if (!Number.isFinite(deltaDb) || deltaDb === 0) {
    return clampMixEnvelopeGain(param, gain)
  }
  const limits = resolveEnvelopeDbLimits(param)
  const rawDb = linearGainToDb(gain)
  if (rawDb < limits.min - 0.05) {
    if (deltaDb < 0) return MUTE_FLOOR_GAIN
    const liftedDb = clampEnvelopeValue(limits.min + deltaDb, limits.min, limits.max)
    return clampMixEnvelopeGain(param, dbToLinearGain(liftedDb))
  }
  if (rawDb <= limits.min + 0.05 && deltaDb < 0) {
    return MUTE_FLOOR_GAIN
  }
  const nextDb = clampEnvelopeValue(rawDb + deltaDb, limits.min, limits.max)
  if (Math.abs(nextDb) <= ZERO_DB_SNAP_EPSILON) {
    return 1
  }
  return clampMixEnvelopeGain(param, dbToLinearGain(nextDb))
}

export function findNearestWindowPointIndex(params: {
  points: readonly MixtapeGainPoint[]
  spanStart: number
  spanEnd: number
  lane: MixtapeEnvelopeParamId
  widthPx: number
  heightPx: number
  offsetX: number
  offsetY: number
  maxDistancePx?: number
}): number {
  const {
    points,
    spanStart,
    spanEnd,
    lane,
    widthPx,
    heightPx,
    offsetX,
    offsetY,
    maxDistancePx = 32
  } = params
  const length = spanEnd - spanStart
  if (!points.length || !(widthPx > 0) || !(heightPx > 0) || !(length > 0)) return -1
  let bestIndex = -1
  let bestDistance = maxDistancePx
  points.forEach((point, index) => {
    const px = ((point.sec - spanStart) * widthPx) / length
    const py = (heightPx * mapMixEnvelopeGainToYPercent(lane, point.gain)) / 100
    const dist = Math.hypot(offsetX - px, offsetY - py)
    if (dist <= bestDistance) {
      bestDistance = dist
      bestIndex = index
    }
  })
  return bestIndex
}

export function hasNonUnityWindowPoints(
  points: readonly MixtapeGainPoint[],
  tolerance = 0.001
): boolean {
  return points.some(
    (point) =>
      Math.abs(point.gain - 1) > tolerance ||
      (typeof point.bend === 'number' && Math.abs(point.bend) > tolerance)
  )
}

export function resetWindowPointsToUnity(points: readonly MixtapeGainPoint[]): MixtapeGainPoint[] {
  if (!points.length) return []
  const firstSec = points[0].sec
  const lastSec = points[points.length - 1].sec
  if (Math.abs(lastSec - firstSec) < 0.0001) {
    return [{ sec: firstSec, gain: 1 }]
  }
  return [
    { sec: firstSec, gain: 1 },
    { sec: lastSec, gain: 1 }
  ]
}
