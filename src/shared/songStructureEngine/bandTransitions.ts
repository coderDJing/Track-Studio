import { barMeans } from './openingCues'
import { sumBands } from './dspKernels'

export function normalizePrefix(values: number[], extent = values.length) {
  const maximum = values.reduce((a, b) => Math.max(a, b), 0) || 0.003
  const end = extent - (extent % 16)
  const inverse = 1 / maximum
  return values.map((v, i) => (i < end ? v / maximum : i < extent ? v * inverse : v))
}

function decays(data: number[], extent: number) {
  const ratios = Array<number>(extent).fill(0)
  let rising = 0
  for (let i = 1; i < extent - 4; i++) {
    const r = (data[i] || 0.003) / (data[i - 1] || 0.003)
    ratios[i] = r
    if (r >= 1) rising++
  }
  const below = ratios.map((v) => (v < 1 ? v : 0))
  return { ratios, mean: rising ? sumBands(below, 0, extent) / rising : 0.003 }
}

export function bassBreaks(bass: number[], mid: number[]) {
  const active = mid.filter(Boolean).length
  if (active < 20) throw new RangeError('Insufficient active beats for bass transitions')
  const bassBand = normalizePrefix(bass).slice(0, active)
  const midBand = mid.slice(0, active)
  for (let i = 0; i < active - 4; i++) {
    if (!bassBand[i]) bassBand[i] = 0.003
    if (!midBand[i]) midBand[i] = 0.003
  }
  const low = decays(bassBand, active),
    presence = decays(midBand, active)
  const lowMean = 0.65 * low.mean,
    midMean = 0.95 * presence.mean
  const below = low.ratios.filter((v) => v > 0 && v <= lowMean).sort((a, b) => a - b)
  const threshold = below.length > 13 ? below[12] : lowMean
  const bars: number[] = []
  for (let beat = 17; beat < active - 3; beat++) {
    if (
      beat % 4 === 1 ||
      beat % 4 === 2 ||
      low.ratios[beat - 1] >= threshold ||
      presence.ratios[beat - 1] >= midMean
    )
      continue
    const b = bassBand[beat - 2],
      m = Math.max(midBand[beat - 2], midBand[beat - 3])
    if (!((b > 0.5 && m > 0.2) || (b > 0.2 && m > 0.5))) continue
    const gain = 1 / (bassBand[beat - 1] || 0.003)
    if (bassBand.slice(beat, beat + 4).some((v) => gain * v > 2.5))
      bars.push(Math.floor((beat + 3) / 4) + 1)
  }
  return { active, bars: bars.length ? bars : Array<number>(Math.floor(active / 4)).fill(0) }
}

export function tonalChanges(density: number[]) {
  const count = Math.floor(density.length / 4)
  const bars = barMeans(density, 1, count)
  const strength = bars.map((v, i) => {
    if (!i || i + 1 === count) return 0
    const r = (v || 0.003) / (bars[i - 1] || 0.003)
    return Math.max(r, 1 / r)
  })
  const found: number[] = []
  for (let i = 1; i < count - 3; i++) {
    if (strength[i] >= 1.8 && (strength[i + 2] + strength[i + 3]) * 0.5 <= 1.11) found.push(i + 1)
  }
  return found.concat(Array<number>(count - found.length).fill(0))
}

export function spectralReturns(peaks: number[]) {
  const values = normalizePrefix(peaks)
  const end = values.length - 4
  const active = values.map((v, i) => Number(i < end && v > 0))
  const sparse = active.reduce((a, b) => a + b, 0) / end < 0.6
  const sums = Array<number>(Math.floor(values.length / 4)).fill(0)
  if (sparse)
    for (let i = 0; i < sums.length - 1; i++) {
      const k = 4 * i
      sums[i] = values[k] + values[k + 1] + values[k + 2] + values[k + 3]
    }
  const rise = (i: number) => (sums[i - 1] && i < sums.length - 1 ? sums[i] / sums[i - 1] : 0)
  const bars: number[] = []
  let gap = 0
  for (let i = 0; i < end; i++) {
    if (!active[i]) {
      gap++
      continue
    }
    const sustained = 1 + active[i + 1] + active[i + 2]
    const bar = Math.floor(i / 4)
    if (
      (gap >= 8 && sustained >= 2) ||
      (sparse &&
        i < end - 4 &&
        gap >= 3 &&
        gap < 8 &&
        sustained === 3 &&
        values[i] >= 0.7 &&
        (rise(bar) >= 1.8 || rise(bar + 1) >= 3))
    )
      bars.push(Math.floor((i + 1) / 4) + 1)
    gap = 0
  }
  return bars
}
