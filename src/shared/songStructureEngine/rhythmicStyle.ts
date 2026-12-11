import { sumBands, type MultiplyAdd } from './dspKernels'
import type { BeatClock } from './analysisBlocks'
import type { percussionMasks } from './beatEnvelopes'
import type { measureBandEnergy } from './bandEnergy'

export type StructureMood = 'high' | 'mid' | 'low'
type DrumMasks = ReturnType<typeof percussionMasks>
type BandEnergy = ReturnType<typeof measureBandEnergy>

function beatPattern(kick: Uint8Array, energy: number[], bpm: number) {
  const bars = Array.from({ length: Math.trunc(energy.length / 16) }, (_, i) => {
    let power = 0
    for (let j = 0; j < 16; j++) power += energy[i * 16 + j]
    return power
  })
  const mean = bars.reduce((a, b) => a + b, 0) / bars.length
  let bar = bars.length < 17 ? 1 : 17
  const first = bars.findIndex((v, i) => i >= bar - 1 && i < bars.length - 3 && v > mean)
  if (first >= 0) bar = first + 1
  const available = Math.floor(kick.length * 0.063) - bar
  const counts = new Uint8Array(4)
  // Each bar has sixteen sixteenth notes. A set bit denotes a kick at that subdivision.
  const steady = 1 + 16 + 256 + 4096
  for (let w = 0; w < Math.min(8, Math.trunc(available / 8)); w++) {
    const patterns = new Set<number>()
    for (const offset of [0, 1, 4, 5]) {
      const start = (bar + w * 8 + offset) * 16
      if (start + 16 > kick.length) continue
      let pattern = 0
      for (let i = 0; i < 16; i++) pattern |= kick[start + i] << i
      patterns.add(pattern)
    }
    counts[0] += Number(patterns.has(steady) || patterns.has(steady << 2))
    counts[1] += Number(patterns.has(1 + (1 << 8) + (1 << 10)))
    counts[2] += Number(patterns.has(1 + (1 << 6) + (1 << 8)))
    counts[3] += Number(patterns.has(1 + (1 << 8)))
  }
  if (counts[0] >= 2) return 'steady'
  const minimum = available >= 64 ? 2 : 1
  if (counts[1] >= minimum) return 'late-double'
  if (counts[2] >= minimum && bpm < 165) return 'early-double'
  return counts[3] >= minimum ? 'half-time' : 'mixed'
}

function spacedBackbeat({ kick, snare }: DrumMasks) {
  let next = 0,
    pairs = 0
  for (let i = 0; i < kick.length - 32; i++) {
    if (!(kick[i] && snare[i])) continue
    const hits = (a: number, b: number, test: (k: number, s: number) => boolean) => {
      for (let j = i + a; j <= i + b; j++) if (test(kick[j], snare[j])) return true
      return false
    }
    const active = (k: number, s: number) => Boolean(k || s)
    if (
      hits(2, 6, active) ||
      hits(10, 14, active) ||
      !hits(7, 9, (k, s) => !k && !!s) ||
      !hits(15, 17, (k, s) => !!(k && s))
    )
      continue
    if (next >= i && next <= i + 2) {
      pairs++
      next = 0
    } else next = i + 17
    if (pairs > 1) return true
  }
  return false
}

function accentedPower(kick: Uint8Array, power: number[], offset: number) {
  if (kick.length && power.length && kick.length - offset < 128) return 0.3
  let maximum = 0
  for (let start = 0; start + offset + 128 <= kick.length; start += 128) {
    let count = 0,
      sum = 0,
      last = -1
    for (let i = start; i < start + 128; i++) {
      if (!kick[i]) continue
      const p = i + offset
      count++
      if (p !== last && p < power.length) sum += power[p]
      if (p + 1 <= power.length - offset && p + 1 < power.length) {
        sum += power[p + 1]
        last = p + 1
      }
    }
    if (count >= 4) maximum = Math.max(maximum, (1 / count) * sum)
  }
  return maximum * 0.0075175301
}

function fadesEvenly(low: number[], mid: number[]) {
  const bars = Math.trunc(low.length / 16)
  if (bars <= 96) return false
  const tail = (data: number[]) => {
    function bar(i: number) {
      const start = (bars - 33 + i) * 16
      const pulse = (p: number) =>
        data[start + p + 4] + data[start + p + 8] + data[start + p + 12] + data[start + p]
      return pulse(2) + pulse(3) + (pulse(0) + pulse(1))
    }
    return Array.from({ length: 16 }, (_, i) => bar(i * 2) + bar(i * 2 + 1))
  }
  const power = tail(mid)
  if (!(
    power[15] < Math.max(...power) * 0.001 &&
    power[15] < power[14] &&
    power[14] < power[13] &&
    power[13] < power[12]
  ))
    return false
  if (power.some((p) => p < 1e-7)) return true
  const ratios = tail(low).map((p, i) => p / power[i])
  const reference = ratios.slice(0, 12)
  return ratios
    .slice(12, 15)
    .every((r) => r >= Math.min(...reference) && r <= Math.max(...reference))
}

export function rhythmicStyle(
  clock: BeatClock,
  energy: BandEnergy,
  masks: DrumMasks,
  sparseOpening: boolean,
  slowRhythm: boolean,
  fma: MultiplyAdd
): StructureMood {
  const { lowPower, midPower } = energy
  const { bpm } = clock
  const accent = accentedPower(masks.kick, lowPower, (clock.position - 1) * 4)
  if (spacedBackbeat(masks) || (slowRhythm && accent < 0.6128)) return 'low'
  const full = sumBands(midPower)
  if (full > 0 && Math.sqrt(sumBands(lowPower) / full) < 0.3979) return 'low'
  if (fadesEvenly(lowPower, midPower)) return 'mid'
  const pattern = beatPattern(masks.kick, lowPower, bpm)
  const clubTempo =
    (bpm >= 127.04 && bpm <= 128.96) || (bpm >= 132.330025 && bpm <= 134.32997500000002)
  const danceTempo = !clubTempo && bpm >= 122.88 && bpm <= 138.66320000000002
  const slower = sparseOpening && bpm >= 96.1 && bpm <= 105.01
  let score = Number(pattern === 'early-double') * -0.6
  score = fma(Number(pattern === 'half-time'), -0.05, score)
  score = fma(Number(pattern === 'late-double'), -0.3, score)
  score = fma(Number(pattern === 'steady') + accent, 0.6, score)
  score = fma(Number(clubTempo), 0.3, score)
  score = fma(Number(danceTempo) + Number(slower), 0.1, score)
  return score > 1 ? 'high' : 'mid'
}

export function hasSteadyBassLift(peaks: number[], quarters: number[]) {
  const extent = peaks.length
  if (extent < 96) return false
  const end = extent - 64
  if (sumBands(peaks, 7, end - 1) / (end - 8) < 0.2) return false
  const count = end - 17
  const maxima = new Float64Array(count)
  const continuity = new Float64Array(count)
  let previous = 0
  for (let i = 1; i < count; i++) {
    const start = 32 + 4 * (i - 1)
    let ordinal = 1
    for (let q = 2; q <= 4; q++)
      if (quarters[start + q - 1] > quarters[start + ordinal - 1]) ordinal = q
    maxima[i] = quarters[start + ordinal - 1]
    const delta = Math.abs(ordinal - previous)
    if (!delta) continuity[i] = 1
    if (delta === 1 || delta === 3)
      continuity[i] = (quarters[start + previous - 1] ?? 0) / (maxima[i] || 0.003)
    previous = ordinal
  }
  if (sumBands(continuity) / count <= 0.91) return false
  const swings = Array.from({ length: count - 6 }, (_, j) => {
    const a = maxima[j + 1] || 0.003,
      b = maxima[j + 2] || 0.003
    return Math.max(a, b) / Math.min(a, b)
  })
  return sumBands(swings) / swings.length >= 1.5
}
