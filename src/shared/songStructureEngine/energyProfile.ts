import { butterworth, cascade, type FrequencyBands } from './analysisFilters'
import { beatWindows } from './beatWindows'
import {
  barEnergy,
  squaredEnergy,
  sumBands,
  type MultiplyAdd,
  type StructureKernels
} from './dspKernels'
import { syncopatedOnsets } from './rhythmEvents'

function openingAccents(
  signal: Float64Array,
  rate: number,
  bpm: number,
  offsetMs: number,
  fma: MultiplyAdd
) {
  const beat = Math.trunc(fma(60 / bpm, rate, 0.5))
  const origin = Math.trunc(fma(offsetMs * 0.001, rate, 0.5))
  if (beat <= 0 || origin >= signal.length) return new Uint8Array()
  const bars = Math.floor((signal.length - origin) / beat / 4)
  const width = Math.trunc(beat * 0.25 + 0.5)
  const result = new Uint8Array(16 * bars)
  const bassFilters = [...butterworth(200, rate, 4), ...butterworth(200, rate, 4)]
  const smoother = butterworth(10, rate, 2)
  const envelope = signal.map((sample) => cascade(smoother, Math.abs(cascade(bassFilters, sample))))
  let runningPeak = 0.0001
  for (let bar = 0; bar < bars; bar++) {
    const accents = new Float64Array(16)
    for (let slot = 0; slot < 16; slot++) {
      const start =
        origin + Math.trunc(bar * beat * 4 + Math.floor(slot / 4) * beat + (slot % 4) * beat * 0.25)
      if (start + width > signal.length) return result.subarray(0, bar * 16)
      let peak = -Infinity
      for (let i = start; i < start + width; i++) {
        peak = Math.max(peak, envelope[i] - (i === 0 ? 0 : envelope[i - 1]))
      }
      accents[slot] = peak
    }
    const maximum = Math.max(0, ...accents)
    for (let hit = 0; hit < 6; hit++) {
      const peak = Math.max(...accents)
      if (!(peak > 0.0001 && peak > maximum * 0.596 && peak > runningPeak * 0.178)) break
      const slot = accents.indexOf(peak)
      result[16 * bar + slot] = 1
      accents[slot] = 0
    }
    runningPeak = Math.max(maximum, runningPeak)
  }
  return result
}

function barPowers(
  signal: Float64Array,
  rate: number,
  bpm: number,
  offsetMs: number,
  fma: MultiplyAdd
) {
  const origin = Math.trunc(fma(offsetMs * 0.001, rate, 0.5))
  const step = (60 / bpm) * rate
  const beats = Math.trunc((signal.length - origin) / step)
  if (beats < 4) return new Float64Array()
  const filter = butterworth(100, rate, 2)[0]
  const bass = signal.map((sample) => filter.next(sample))
  const quarter = Math.trunc(rate * (1 / bpm) * 15 + 0.5)
  const period = Math.trunc(rate * (1 / bpm) * 60 + 0.5)
  const scale = rate > 5512.45 && rate < 5512.55 ? 1 : 4
  const position = (i: number) => Math.trunc(i * step + origin + 1.5)
  const powers = new Float64Array(4 * beats)
  for (let i = 0; i < beats; i++) {
    const first = position(i)
    const end = Math.min(i + 2 < beats ? position(i + 1) : first + period - 1, bass.length + 1)
    for (let q = 0; q < 4; q++) {
      const from = first + q * quarter
      const to = q === 3 ? end : Math.min(from + quarter, end)
      powers[4 * i + q] = squaredEnergy(bass, from - 1, to - 1, fma) * scale
    }
  }
  return Float64Array.from({ length: Math.trunc(beats / 4) }, (_, bar) =>
    barEnergy(powers, 16 * bar)
  )
}

function hasRegularAccents(
  mask: Uint8Array,
  signal: Float64Array,
  rate: number,
  bpm: number,
  offsetMs: number,
  fma: MultiplyAdd
) {
  const bars = Math.floor(mask.length / 16)
  const matches = Array.from({ length: bars }, (_, bar) => {
    const accents = mask.subarray(16 * bar, 16 * (bar + 1))
    return [0, 2].some((phase) => accents.every((hit, q) => hit === Number(q % 4 === phase)))
  })
  const windowHit = (start: number) => [1, 2, 5, 6].some((i) => matches[start + i])
  let possible = false
  for (let bar = 0; bar < bars && !possible; bar++) {
    let hits = 0
    for (let i = bar; i < Math.min(bar + 64, bars); i += 8) if (windowHit(i)) hits++
    possible = hits >= 2
  }
  if (!possible) return false
  const powers = barPowers(signal, rate, bpm, offsetMs, fma)
  let first = powers.length >= 17 ? 17 : 1
  const mean = sumBands(powers) / powers.length
  for (let i = first; i < powers.length - 2; i++) {
    if (powers[i - 1] > mean) {
      first = i
      break
    }
  }
  const available = Math.min(8, Math.floor((Math.trunc(mask.length * 0.063) - first) / 8))
  let hits = 0
  for (let window = 0; window < available; window++) {
    if (windowHit(first - 1 + window * 8)) hits++
  }
  return hits >= 2
}

export function openingProfile(
  bands: FrequencyBands,
  bpm: number,
  offsetMs: number,
  dsp: StructureKernels
) {
  const rate = bands.rate / 8
  const fma = dsp.structureFusedMultiplyAdd
  const signal = bands.midrange.subarray(0, Math.trunc(rate * 210))
  const accents = openingAccents(signal, rate, bpm, offsetMs, fma)
  const regular = hasRegularAccents(accents, signal, rate, bpm, offsetMs, fma)
  const earlyBeats = beatWindows(
    Math.min(bands.frames - 1, Math.trunc(bands.rate * 210)),
    bands.rate,
    bpm,
    offsetMs,
    8,
    fma
  ).count
  const groups = Math.floor(earlyBeats / 8)
  const limit = Math.min(groups * 16, accents.length - 15)
  let sparseAccent = false
  if (groups >= 2 && accents.length >= 64) {
    for (let i = 0; i < limit && !sparseAccent; i++) {
      sparseAccent = accents
        .subarray(i, i + 16)
        .every((hit, q) => hit === Number(q === 0 || q === 6))
    }
  }
  return {
    accents,
    sparseAccent,
    regular,
    onsets: syncopatedOnsets(signal, accents, rate, bpm, offsetMs, regular, dsp)
  }
}
