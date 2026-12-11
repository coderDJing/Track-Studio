import { sumBands, type MultiplyAdd, type StructureKernels } from './dspKernels'

function onsetFilter(rate: number, fma: MultiplyAdd) {
  const clock = rate + rate
  const upper = Math.tan(1884.9555921538758 / clock) * clock
  const lower = Math.tan(31.41592653589793 / clock) * clock
  const inverseRate = 1 / rate
  const poles = [0, 1].flatMap((index) => {
    const pole = Math.cos(index * (Math.PI / 4) + Math.PI / 8) * 2 * upper
    const damping = pole + pole
    const scaled = inverseRate * (upper * upper)
    const gain = 1 / fma(inverseRate, scaled + damping, 4)
    const square = scaled * inverseRate
    return [
      4 * gain,
      -8 * gain,
      4 * gain,
      (square - 4 + (square - 4)) * gain,
      (fma(-inverseRate, damping, square) + 4) * gain
    ]
  })
  const gain = 1 / fma(inverseRate, lower, 2)
  return Float64Array.from([
    ...poles,
    ...poles,
    fma(lower, inverseRate, 0) * gain,
    fma(inverseRate, lower, -2) * gain
  ])
}

export function syncopatedOnsets(
  signal: Float64Array,
  accents: Uint8Array,
  rate: number,
  bpm: number,
  offsetMs: number,
  regular: boolean,
  dsp: StructureKernels
) {
  const step = (60 / bpm) * rate
  const anchor = Math.trunc(rate * offsetMs * 0.001 + 0.5)
  const beats = Math.trunc((signal.length - anchor) / step)
  if (beats < 8) return []
  const fma = dsp.structureFusedMultiplyAdd
  const derivative = dsp.structureOnsetDerivative(signal, onsetFilter(rate, fma))
  const quarter = Math.trunc(fma(0.25, step, 0.5))
  const tolerance = Math.trunc(fma(0.125, step, 0.5))
  const twoBeats = Math.trunc(step + step + 0.5)
  const fourBeats = Math.trunc(fma(4, step, 0.5))
  const origin = Math.trunc(fma(offsetMs * 0.001, rate, 0.5))
  const position = (beat: number) => Math.trunc(beat * step + anchor + 1.5)
  const groups = Math.trunc(beats / 8)
  const peaks: number[] = []
  for (let group = 0; group < groups; group++) {
    const start = position(group * 4)
    const block = derivative.subarray(start - 1, position(group * 4 + 4) - 1)
    const ranked = Array.from(block.keys()).sort((a, b) => block[b] - block[a])
    for (let j = 0; j + 1 < ranked.length && peaks.length < groups * 8; j++) {
      const sample = start + ranked[j]
      if (peaks.some((p) => Math.abs(sample + 1 - p) <= quarter - 20)) continue
      if (0.9886 * block[ranked[j]] > block[ranked[j + 1]]) peaks.push(sample)
      else if (!(j + 2 < ranked.length && 0.9886 * block[ranked[j + 1]] > block[ranked[j + 2]]))
        break
    }
  }
  peaks.sort((a, b) => a - b)
  const active = [...peaks]
  const events: number[] = []
  for (let i = 0; i < peaks.length; i++) {
    const sample = peaks[i]
    const near = (period: number, before: number) =>
      active.some(
        (p) =>
          p !== 0 &&
          [sample - period, sample + period].some(
            (other) => other >= p - before && other <= p + tolerance
          )
      )
    const paired = near(twoBeats, tolerance)
    const repeated = near(fourBeats, quarter)
    const slot = Math.trunc((sample - origin) / quarter)
    if (
      !paired ||
      (slot >= 6 &&
        slot + 5 < accents.length &&
        (accents[slot] === 1 ||
          !(
            (accents[slot - 4] && accents[slot + 2]) ||
            (accents[slot - 6] && accents[slot + 5]) ||
            (accents[slot - 4] && accents[slot + 4])
          )))
    ) {
      active[i] = 0
    }
    const maskSlot = Math.trunc((sample - origin - 1) / quarter)
    if (
      (paired || repeated) &&
      (regular || maskSlot < 0 || maskSlot + 1 >= accents.length || !accents[maskSlot])
    ) {
      events.push(sample - origin)
    }
  }
  return events
}

export function hasSlowSparseRhythm(
  events: readonly number[],
  energy: readonly number[],
  beatPositions: readonly number[],
  count: number,
  rate: number,
  bpm: number,
  fma: MultiplyAdd
) {
  if (bpm >= 83.9) return false
  const powers: number[] = []
  for (let i = 0; i + 16 <= energy.length; i += 16) {
    let sum = energy[i]
    for (let j = 1; j < 16; j++) sum += energy[i + j]
    powers.push(sum)
  }
  const mean = sumBands(powers) / powers.length
  const beat = (1 / bpm) * 60
  const step = beat * rate
  const period = Math.trunc(fma(beat, rate, 0.5))
  const quarter = Math.trunc((1 / bpm) * 15 * rate + 0.5)
  const tolerance = (1 / bpm) * 7.5 * rate
  let hits = 0
  let total = 0
  for (let bar = 0; bar < powers.length - 3 && total < 64; bar++) {
    if (powers[bar] <= mean || 4 * bar >= count) continue
    const first = beatPositions[4 * bar]
    const last = beatPositions[Math.min(4 * bar + 31, count - 1)]
    for (let i = 0; i + 1 < events.length && total < 64; i++) {
      if (events[i] < first) continue
      if (events[i] > last) break
      const quotient = (events[i] - first) / period
      const phase = quotient - Math.trunc(quotient) * period
      const inside = phase >= quarter && phase <= quarter * 3
      const gap = events[i + 1] - events[i]
      if (gap <= tolerance) continue
      if (!inside && gap > 2 * step - tolerance && gap < 2 * step + tolerance) total++
      if (inside && gap > fma(beat, rate, -tolerance) && gap < fma(beat, rate, tolerance)) {
        hits++
        total++
      }
    }
  }
  return total === 0 || hits / total <= 0.5
}
