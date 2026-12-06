// Adapted from ClubCraft crates/core/src/mix.rs at 9afec47.
// Copyright (c) 2026 the ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.
export type MixtapeEnvelopePoint = {
  sec: number
  gain: number
  // Shape of the segment from this point to the next. Positive bows upward.
  bend?: number
}

const BEND_STEEPNESS = 5

const segmentExponent = (from: MixtapeEnvelopePoint, to: MixtapeEnvelopePoint) =>
  (to.gain > from.gain ? -(from.bend ?? 0) : (from.bend ?? 0)) * BEND_STEEPNESS

export function normalizeMixtapeEnvelopeBend(value: unknown): { bend?: number } {
  if (typeof value !== 'number' || !Number.isFinite(value)) return {}
  const bend = Number(Math.max(-1, Math.min(1, value)).toFixed(6))
  return Math.abs(bend * BEND_STEEPNESS) < 0.001 ? {} : { bend }
}

export function interpolateMixtapeEnvelopeGain(
  from: MixtapeEnvelopePoint,
  to: MixtapeEnvelopePoint,
  ratio: number
) {
  const k = segmentExponent(from, to)
  const shaped = Math.abs(k) < 0.001 ? ratio : Math.expm1(k * ratio) / Math.expm1(k)
  return from.gain + (to.gain - from.gain) * shaped
}

export function mixtapeEnvelopeTimeRatio(
  from: MixtapeEnvelopePoint,
  to: MixtapeEnvelopePoint,
  gain: number
) {
  const ratio = (gain - from.gain) / (to.gain - from.gain)
  const k = segmentExponent(from, to)
  return Math.abs(k) < 0.001 ? ratio : Math.log1p(ratio * Math.expm1(k)) / k
}

export function mixtapeEnvelopeBendThrough(from: number, to: number, midpoint: number) {
  if (Math.abs(to - from) < 0.0001) return 0
  const ratio = Math.max(0.005, Math.min(0.995, (midpoint - from) / (to - from)))
  const k = 2 * Math.log(1 / ratio - 1)
  return Math.max(-1, Math.min(1, (to > from ? -k : k) / BEND_STEEPNESS))
}

// Restricting an exponential to either side of a cut scales its exponent with time.
export function splitMixtapeEnvelopeSegment(
  left: MixtapeEnvelopePoint,
  right: MixtapeEnvelopePoint,
  sec: number
): [MixtapeEnvelopePoint, MixtapeEnvelopePoint] {
  const ratio = (sec - left.sec) / (right.sec - left.sec)
  const { bend = 0, ...start } = left
  return [
    { ...start, ...normalizeMixtapeEnvelopeBend(bend * ratio) },
    {
      sec,
      gain: interpolateMixtapeEnvelopeGain(left, right, ratio),
      ...normalizeMixtapeEnvelopeBend(bend * (1 - ratio))
    }
  ]
}
