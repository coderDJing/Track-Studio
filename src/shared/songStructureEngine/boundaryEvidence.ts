import type { TrackFeatures } from './trackFeatures'

function sumBars(source: readonly number[], offset: number, trailing: number) {
  const count = Math.ceil((source.length - offset + 1) / 4)
  return Array.from({ length: count }, (_, i) => {
    if (i + trailing >= count) return 0
    const k = offset - 1 + 4 * i
    return source[k] + source[k + 1] + source[k + 2] + source[k + 3]
  })
}

export function boundaryEvidence({ clock, timbre, energy, percussion, density }: TrackFeatures) {
  const offset = clock.position
  const bass = sumBars(timbre.bassStrength, offset, 2)
  const presence = sumBars(timbre.presenceLevel, offset, 1)
  const peak = timbre.amplitude.reduce((a, b) => Math.max(a, b), 0)
  if (peak <= 0) throw new RangeError('No mid-band amplitude for boundary comparison')
  const amplitude = sumBars(
    timbre.amplitude.map((v) => v * (1 / peak)),
    offset,
    1
  ).map((v) => v * 0.25)
  const bassEdges = bass.map((v, i) => {
    if (!i || i + 1 === bass.length) return 0
    const p = bass[i - 1],
      k = 4 * i
    const quiet =
      v <= 750 && p <= 750 && timbre.bassStrength[k] <= 0.09 && timbre.bassStrength[k - 1] <= 0.09
    return Number(!quiet && (v > 1.2 * p || p > 1.2 * v))
  })
  const presenceEdges = presence.map((v, i) => {
    if (!i || i + 1 === presence.length) return 0
    const a = v || 0.003,
      b = presence[i - 1] || 0.003
    return Number(a / b > 1.2 || b / a > 1.21)
  })
  const attack = energy.peaks.map((v, i) => {
    if (!i) return 0
    const previous = energy.peaks[i - 1]
    const weight = v > previous * 1.77 ? 1 : previous > v * 2 ? 0.5 : 0
    return previous <= 0.09 && v <= 0.09 ? weight * 0.8 : weight
  })
  return {
    offset,
    bass,
    presence,
    amplitude,
    bassEdges,
    presenceEdges,
    attack,
    peaks: energy.peaks,
    percussion,
    density
  }
}

export type BoundaryEvidence = ReturnType<typeof boundaryEvidence>

const initialSteps = [32, 64, 16, 96, 48, 80]

export function scanBassEntries(e: BoundaryEvidence, start: number) {
  const length = e.attack.length + 1 - e.offset
  const entries = [start]
  let step = 0,
    base = start,
    previous = 1
  while (previous < length - 4 || step < 6) {
    previous = base + (initialSteps[step] ?? 16 * (step + 1))
    const k = previous - 1
    if (
      previous < length &&
      (e.attack[k] === 1 ||
        e.attack[k - 1] === 1 ||
        e.bassEdges[Math.floor((previous - e.offset) / 4)] === 1)
    ) {
      entries.push(previous)
      base = previous
      step = 0
    } else step++
  }
  return entries.filter(Boolean)
}
