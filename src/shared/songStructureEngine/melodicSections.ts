import type { TrackFeatures } from './trackFeatures'
import { sumBands } from './dspKernels'
import { boundaryEvidence } from './boundaryEvidence'

function relativeLevels(values: number[]) {
  const inverse = 1 / (Math.max(...values) || 0.003)
  return values.map((v) => v * inverse)
}

export function melodicRoles(f: TrackFeatures, starts: number[], mood: 'mid' | 'low') {
  if (starts.length === 1) return [10]
  const presence = relativeLevels(boundaryEvidence(f).presence)
  const roles = starts.map(() => 0)
  if (!sumBands(presence)) return roles
  const spectral = relativeLevels(f.spectra.relativePeaks)
  const density = Array.from(
    { length: Math.max(f.density.length, 4 * presence.length) },
    (_, i) => f.density[i] ?? 0
  )
  const bars = starts.map((b) => Math.trunc((b - starts[0]) / 4) + 1)
  bars.push(presence.filter(Boolean).length - 2)
  function bySection(data: number[], unit: number) {
    return relativeLevels(
      starts.map((_, i) => {
        const from = (bars[i] - 1) * unit,
          to = (bars[i + 1] - 1) * unit
        if (to - from <= 2) {
          if (to < 1 || to > data.length)
            throw new RangeError('Section level exceeds available features')
          return data[to - 1]
        }
        return from < 0 || to > data.length ? 0 : sumBands(data, from, to) / (to - from)
      })
    )
  }
  const tone = bySection(density, 4),
    peaks = bySection(spectral, 4),
    high = bySection(presence, 1)
  const sorted = peaks.filter(Boolean).sort((a, b) => a - b)
  const toneMean = sumBands(tone) / starts.length
  const peakMean = sorted.length ? sumBands(sorted) / sorted.length : 0
  roles[0] = 10
  for (let i = 0; i < roles.length; i++) {
    if (high[i] < 0.4 || (peakMean >= 0.4 && peaks[i] < 0.4)) continue
    let chorus = tone[i] > (toneMean > 0.8 ? 0.92 : 0.91) || (tone[i] > 0.8 && peaks[i] > 0.88)
    if (!chorus && i) {
      peaks[i] ||= 0.003
      peaks[i - 1] ||= 0.003
      chorus = tone[i] > 0.85 && peaks[i] > 0.65 && peaks[i] / peaks[i - 1] > 1.3
      if (!chorus) {
        tone[i] ||= 0.003
        tone[i - 1] ||= 0.003
        const ratio = tone[i] / tone[i - 1]
        chorus = (tone[i] > 0.85 && ratio > 1.5) || (roles[i - 1] === 40 && ratio > 0.88)
      }
    }
    if (chorus) roles[i] = 40
  }
  for (let i = 1; i < roles.length; i++) {
    if (roles[i] === 40) continue
    const factor = roles[i - 1] === 40 ? (mood === 'mid' ? 0.6 : 0.62) : mood === 'mid' ? 0.5 : 0.54
    if (roles[i - 1] === 10 && !peaks[i]) roles[i] = 10
    else if (factor * peaks[i - 1] > peaks[i]) roles[i] = 50
  }
  return roles
}
