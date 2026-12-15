import {
  interpolateMixtapeEnvelopeGain,
  mixtapeEnvelopeBendThrough,
  normalizeMixtapeEnvelopeBend,
  splitMixtapeEnvelopeSegment
} from '@shared/mixtapeEnvelopeBend'
import {
  clampMixEnvelopeGain,
  dbToLinearGain,
  linearGainToDb,
  mapMixEnvelopeGainToYPercent,
  mapMixEnvelopeYPercentToGain,
  normalizeMixEnvelopePoints,
  sampleMixEnvelopeAtSec
} from './gainEnvelope'
import type { MixtapeEnvelopeParamId, MixtapeGainPoint } from './types'

export const ENVELOPE_POINT_HIT_PX = 12
export const ENVELOPE_SNAP_PX = 7
export const ENVELOPE_SNAP_RELEASE_PX = 12
export const ENVELOPE_TIME_EPSILON = 0.0002
export const cloneEnvelope = (points: MixtapeGainPoint[]) => points.map((point) => ({ ...point }))
export const clampEnvelopeValue = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

export const resolveMagneticEnvelopeTime = (options: {
  sec: number
  grid: readonly { sec: number }[]
  pxPerSec: number
  enabled: boolean
  latched: number | null
  min: number
  max: number
}) => {
  const { sec, grid, pxPerSec, enabled, latched, min, max } = options
  const free = clampEnvelopeValue(sec, min, max)
  if (!enabled) return { sec: free, latched: null }
  if (
    latched !== null &&
    latched >= min &&
    latched <= max &&
    Math.abs(sec - latched) * pxPerSec <= ENVELOPE_SNAP_RELEASE_PX
  )
    return { sec: latched, latched }
  let best: number | null = null
  let distance = ENVELOPE_SNAP_PX
  for (const line of grid) {
    const target = Number(line.sec.toFixed(4))
    if (target < min || target > max) continue
    const pixels = Math.abs(sec - target) * pxPerSec
    if (pixels <= distance) {
      best = target
      distance = pixels
    }
  }
  return { sec: best ?? free, latched: best }
}

export const resolveEnvelopeDbLimits = (param: MixtapeEnvelopeParamId) => ({
  min: linearGainToDb(mapMixEnvelopeYPercentToGain(param, 100)),
  max: linearGainToDb(mapMixEnvelopeYPercentToGain(param, 0))
})

// Translate screen movement in the displayed dB domain, including crossing the 0 dB line.
export const moveEnvelopeDb = (
  param: MixtapeEnvelopeParamId,
  db: number,
  deltaY: number,
  height: number
) => {
  if (deltaY === 0) return db
  const y = mapMixEnvelopeGainToYPercent(param, dbToLinearGain(db))
  const next = mapMixEnvelopeYPercentToGain(param, y + (deltaY / height) * 100)
  return linearGainToDb(next)
}

export const shiftEnvelopePointsDb = (
  param: MixtapeEnvelopeParamId,
  points: MixtapeGainPoint[],
  indices: number[],
  deltaDb: number
) => {
  const selected = new Set(indices)
  const values = points.filter((_, i) => selected.has(i)).map((point) => linearGainToDb(point.gain))
  if (!values.length) return cloneEnvelope(points)
  const limits = resolveEnvelopeDbLimits(param)
  // Limit the group as a whole so its shape survives contact with either bound.
  const delta = clampEnvelopeValue(
    deltaDb,
    Math.min(0, limits.min - Math.min(...values)),
    Math.max(0, limits.max - Math.max(...values))
  )
  return points.map((point, i) =>
    selected.has(i)
      ? {
          ...point,
          gain: clampMixEnvelopeGain(param, dbToLinearGain(linearGainToDb(point.gain) + delta))
        }
      : { ...point }
  )
}

export const boundaryGain = (
  param: MixtapeEnvelopeParamId,
  points: MixtapeGainPoint[],
  sec: number,
  side: 'left' | 'right'
) => {
  const same = points.filter((point) => Math.abs(point.sec - sec) < 0.00005)
  return same.length
    ? same[side === 'left' ? 0 : same.length - 1].gain
    : sampleMixEnvelopeAtSec(param, points, sec)
}

export function splitEnvelopeAt(points: MixtapeGainPoint[], sec: number) {
  const index = points.findIndex((point) => point.sec >= sec)
  if (index <= 0 || points[index].sec === sec) return points
  const [left, middle] = splitMixtapeEnvelopeSegment(points[index - 1], points[index], sec)
  return [...points.slice(0, index - 1), left, middle, ...points.slice(index)]
}

export function sliceEnvelope(
  param: MixtapeEnvelopeParamId,
  points: MixtapeGainPoint[],
  start: number,
  end: number
) {
  const split = splitEnvelopeAt(splitEnvelopeAt(points, start), end)
  return [
    split.filter((point) => point.sec === start).at(-1) ?? {
      sec: start,
      gain: boundaryGain(param, points, start, 'right')
    },
    ...split.filter((point) => point.sec > start && point.sec < end),
    { sec: end, gain: boundaryGain(param, points, end, 'left') }
  ]
}

// Paired boundary points preserve the original envelope on both sides of a local edit.
export const replaceEnvelopeRange = (
  param: MixtapeEnvelopeParamId,
  base: MixtapeGainPoint[],
  start: number,
  end: number,
  replacement: MixtapeGainPoint[],
  duration: number
) => {
  const left = Number(start.toFixed(4)),
    right = Number(end.toFixed(4))
  if (right - left < ENVELOPE_TIME_EPSILON || !replacement.length) return cloneEnvelope(base)
  const split = splitEnvelopeAt(splitEnvelopeAt(base, left), right)
  const before = split.filter((point) => point.sec < left)
  const after = split.filter((point) => point.sec > right)
  const rightEdge = split.filter((point) => point.sec === right).at(-1) ?? {
    sec: right,
    gain: boundaryGain(param, base, right, 'right')
  }
  return [
    ...cloneEnvelope(before),
    ...(left > 0 ? [{ sec: left, gain: boundaryGain(param, base, left, 'left') }] : []),
    ...cloneEnvelope(replacement),
    ...(right < duration ? [{ ...rightEdge }] : []),
    ...cloneEnvelope(after)
  ]
}

export const shiftEnvelopeRange = (
  param: MixtapeEnvelopeParamId,
  base: MixtapeGainPoint[],
  start: number,
  end: number,
  deltaDb: number,
  duration: number
) => {
  if (Math.abs(deltaDb) < 0.00001) return cloneEnvelope(base)
  const inner = sliceEnvelope(param, base, start, end)
  return replaceEnvelopeRange(
    param,
    base,
    start,
    end,
    shiftEnvelopePointsDb(
      param,
      inner,
      inner.map((_, index) => index),
      deltaDb
    ),
    duration
  )
}

export function bendEnvelopeSegment(
  param: MixtapeEnvelopeParamId,
  from: MixtapeGainPoint,
  to: MixtapeGainPoint,
  deltaY: number,
  height: number
) {
  if (to.sec - from.sec < ENVELOPE_TIME_EPSILON || from.gain === to.gain) return { ...from }
  const { bend: _previousBend, ...point } = from
  const midpoint = interpolateMixtapeEnvelopeGain(from, to, 0.5)
  const target = dbToLinearGain(moveEnvelopeDb(param, linearGainToDb(midpoint), deltaY, height))
  return {
    ...point,
    ...normalizeMixtapeEnvelopeBend(mixtapeEnvelopeBendThrough(from.gain, to.gain, target))
  }
}

export type EnvelopeSegmentShape = 'linear' | 'easeIn' | 'easeOut' | 'sCurve' | 'sharp'

export function applyEnvelopeSegmentShape(
  base: MixtapeGainPoint[],
  index: number,
  shape: EnvelopeSegmentShape
): MixtapeGainPoint[] {
  const from = base[index]
  const to = base[index + 1]
  if (!from || !to || to.sec - from.sec < ENVELOPE_TIME_EPSILON || from.gain === to.gain) {
    return cloneEnvelope(base)
  }
  const next = cloneEnvelope(base)
  const rising = to.gain > from.gain
  const signedBend = (magnitude: number, easeIn: boolean) => {
    // In mixtapeEnvelopeBend, k > 0 produces slow-start / fast-end (ease-in).
    // When rising, k = -bend * 5 -> ease-in uses negative bend; when falling, k = +bend * 5.
    const sign = rising ? (easeIn ? -1 : 1) : easeIn ? 1 : -1
    return normalizeMixtapeEnvelopeBend(sign * magnitude)
  }
  const { bend: _oldBend, ...cleanFrom } = next[index]
  if (shape === 'linear') {
    next[index] = cleanFrom
    return next
  }
  if (shape === 'easeIn') {
    next[index] = { ...cleanFrom, ...signedBend(0.52, true) }
    return next
  }
  if (shape === 'easeOut') {
    next[index] = { ...cleanFrom, ...signedBend(0.52, false) }
    return next
  }
  if (shape === 'sharp') {
    next[index] = { ...cleanFrom, ...signedBend(0.92, true) }
    return next
  }
  // sCurve: split segment at midpoint with easeIn first half + easeOut second half
  if (to.sec - from.sec < ENVELOPE_TIME_EPSILON * 2) {
    next[index] = cleanFrom
    return next
  }
  const midSec = Number(((from.sec + to.sec) / 2).toFixed(4))
  const midGain = Number(((from.gain + to.gain) / 2).toFixed(6))
  next.splice(
    index,
    1,
    { ...cleanFrom, ...signedBend(0.56, true) },
    { sec: midSec, gain: midGain, ...signedBend(0.56, false) }
  )
  return next
}

// The line tool draws in dB coordinates. Approximate its line in the gain domain.
// Adaptive subdivision limits audible/visual error to 0.08 dB without per-pixel nodes.
export const buildEnvelopeRamp = (
  param: MixtapeEnvelopeParamId,
  start: MixtapeGainPoint,
  end: MixtapeGainPoint
) => {
  if (end.sec - start.sec < ENVELOPE_TIME_EPSILON) return [start, end]
  const a = linearGainToDb(start.gain),
    b = linearGainToDb(end.gain)
  const sample = (ratio: number): MixtapeGainPoint => {
    return {
      sec: start.sec + (end.sec - start.sec) * ratio,
      gain: dbToLinearGain(a + (b - a) * ratio)
    }
  }
  const points: MixtapeGainPoint[] = [{ ...start }]
  const split = (left: number, right: number, depth: number) => {
    const p = sample(left),
      q = sample(right),
      middle = sample((left + right) / 2)
    const error = Math.abs(linearGainToDb((p.gain + q.gain) / 2) - linearGainToDb(middle.gain))
    if (error > 0.08 && depth < 7 && q.sec - p.sec > 0.001) {
      split(left, (left + right) / 2, depth + 1)
      split((left + right) / 2, right, depth + 1)
    } else points.push({ sec: Number(q.sec.toFixed(4)), gain: clampMixEnvelopeGain(param, q.gain) })
  }
  split(0, 1, 0)
  return points
}

export type EnvelopeRangeShape = 'fadeIn' | 'fadeOut' | 'dip' | 'boost' | 'cut' | 'flat'

export const buildEnvelopeRangeShape = (
  param: MixtapeEnvelopeParamId,
  base: MixtapeGainPoint[],
  start: number,
  end: number,
  shape: EnvelopeRangeShape,
  duration: number
): MixtapeGainPoint[] => {
  const left = Number(Math.max(0, Math.min(duration, start)).toFixed(4))
  const right = Number(Math.max(0, Math.min(duration, end)).toFixed(4))
  const span = right - left
  if (span < ENVELOPE_TIME_EPSILON) return cloneEnvelope(base)
  const limits = resolveEnvelopeDbLimits(param)
  const floorGain = Math.max(0.0001, clampMixEnvelopeGain(param, dbToLinearGain(limits.min)))
  const unityGain = clampMixEnvelopeGain(param, 1)
  const dipGain = clampMixEnvelopeGain(param, dbToLinearGain(Math.max(limits.min, -6)))
  const boostGain = clampMixEnvelopeGain(param, dbToLinearGain(Math.min(limits.max, 3)))
  let replacement: MixtapeGainPoint[]
  if (shape === 'fadeIn') {
    replacement = [
      { sec: left, gain: floorGain },
      { sec: right, gain: unityGain }
    ]
  } else if (shape === 'fadeOut') {
    replacement = [
      { sec: left, gain: unityGain },
      { sec: right, gain: floorGain }
    ]
  } else if (shape === 'dip') {
    const edge = Math.min(span * 0.2, 0.25)
    replacement =
      span > edge * 2 + ENVELOPE_TIME_EPSILON
        ? [
            { sec: left, gain: unityGain },
            { sec: Number((left + edge).toFixed(4)), gain: dipGain },
            { sec: Number((right - edge).toFixed(4)), gain: dipGain },
            { sec: right, gain: unityGain }
          ]
        : [
            { sec: left, gain: dipGain },
            { sec: right, gain: dipGain }
          ]
  } else if (shape === 'boost') {
    const edge = Math.min(span * 0.2, 0.25)
    replacement =
      span > edge * 2 + ENVELOPE_TIME_EPSILON
        ? [
            { sec: left, gain: unityGain },
            { sec: Number((left + edge).toFixed(4)), gain: boostGain },
            { sec: Number((right - edge).toFixed(4)), gain: boostGain },
            { sec: right, gain: unityGain }
          ]
        : [
            { sec: left, gain: boostGain },
            { sec: right, gain: boostGain }
          ]
  } else if (shape === 'cut') {
    replacement = [
      { sec: left, gain: floorGain },
      { sec: right, gain: floorGain }
    ]
  } else {
    replacement = [
      { sec: left, gain: unityGain },
      { sec: right, gain: unityGain }
    ]
  }
  return normalizeMixEnvelopePoints(
    param,
    replaceEnvelopeRange(param, base, left, right, replacement, duration),
    duration
  )
}
