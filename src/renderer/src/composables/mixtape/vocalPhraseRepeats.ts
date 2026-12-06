import { vocalBands } from '@shared/mixtapeVocalTimbre'

const steps = 16
export type VocalBar = {
  start: number
  end: number
  sourceMin: number
  sourceMax: number
  bins: number[]
}
export type VocalRepeat = { repeatAt?: number; loop: number }
type BarSignature = VocalBar & {
  weight: Float32Array
  shape: Float32Array
  coarse: Float32Array
  activity: number
}

export function vocalBarSignatures(
  grid: VocalBar[],
  peaks: number[],
  spectra: Float32Array[]
): BarSignature[] {
  const loud = peaks.filter((v) => v > 0.002).sort((a, b) => a - b)
  if (!loud.length) return []
  const typical = loud[Math.floor(loud.length * 0.8)]
  const gate = Math.max(0.003, typical * 0.09)
  const mean = new Float64Array(vocalBands)
  let count = 0
  for (let i = 0; i < peaks.length; i++)
    if (peaks[i] >= gate) {
      for (let b = 0; b < vocalBands; b++) mean[b] += spectra[i][b]
      count++
    }
  if (!count) return []
  for (let b = 0; b < vocalBands; b++) mean[b] /= count
  return grid.map((bar) => {
    const weight = new Float32Array(steps),
      shape = new Float32Array(steps * vocalBands),
      coarse = new Float32Array(8)
    let activity = 0
    for (let k = 0; k < steps; k++) {
      const i = bar.bins[k]
      if (!(peaks[i] >= gate)) continue
      const w = Math.min(1, peaks[i] / (typical * 0.4))
      weight[k] = w
      activity += w
      let norm = 0,
        centroid = 0
      for (let b = 0; b < vocalBands; b++) {
        const x = spectra[i][b] - 0.8 * mean[b]
        shape[k * vocalBands + b] = x
        norm += x * x
        centroid += (Math.max(0, x) * (b + 1)) / vocalBands
      }
      norm = Math.sqrt(norm)
      if (norm > 0.0001) for (let b = 0; b < vocalBands; b++) shape[k * vocalBands + b] /= norm
      const beat = Math.floor(k / 4)
      coarse[2 * beat] += w / 4
      coarse[2 * beat + 1] += (w * centroid) / (4 * Math.max(1, norm))
    }
    return { ...bar, weight, shape, coarse, activity }
  })
}

function similarity(bars: BarSignature[], a: number, b: number, n: number) {
  let sum = 0,
    mass = 0
  for (let j = 0; j < n; j++) {
    const left = bars[a + j],
      right = bars[b + j]
    for (let k = 0; k < steps; k++) {
      const wa = left.weight[k],
        wb = right.weight[k]
      mass += Math.max(wa, wb)
      if (!wa || !wb) continue
      let dot = 0
      const offset = k * vocalBands
      for (let band = 0; band < vocalBands; band++)
        dot += left.shape[offset + band] * right.shape[offset + band]
      sum += Math.min(wa, wb) * Math.max(0, dot)
    }
  }
  return mass ? sum / mass : 0
}

// Search the whole recording at bar offsets. Screen with beat-level descriptors,
// then compare the most likely passages at sixteenth-note resolution.
export async function vocalPhraseRepeats(
  bars: BarSignature[],
  length: number,
  stale: () => boolean
) {
  const evidence = new Map<number, VocalRepeat>()
  const windows = bars.slice(0, Math.max(0, bars.length - length + 1)).map((_, i) => {
    const phrase = bars.slice(i, i + length)
    return {
      min: Math.min(...phrase.map((bar) => bar.sourceMin)),
      max: Math.max(...phrase.map((bar) => bar.sourceMax)),
      active:
        phrase.every((bar, j) => !j || Math.abs(bar.start - phrase[j - 1].end) < 0.001) &&
        phrase.reduce((sum, bar) => sum + bar.activity, 0) >= steps * length * 0.2
    }
  })
  let slice = performance.now()
  for (let a = 0; a < windows.length; a++) {
    if (stale()) return evidence
    if (performance.now() - slice > 8) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      if (stale()) return evidence
      slice = performance.now()
    }
    const current = windows[a]
    if (!current.active) continue
    const self = Math.max(
      similarity(bars, a, a + 1, length - 1),
      similarity(bars, a, a + 2, length - 2)
    )
    const loop = Math.min(1, Math.max(0, (self - 0.7) / 0.22))
    const result: VocalRepeat = { loop }
    evidence.set(bars[a].start, result)
    if (loop === 1) continue
    const shortlist: { b: number; distance: number }[] = []
    const anchors: number[] = []
    for (let quarter = 0; quarter < 4; quarter++) {
      let best = Math.floor((quarter * length) / 4)
      for (let j = best + 1; j < Math.floor(((quarter + 1) * length) / 4); j++)
        if (bars[a + j].activity > bars[a + best].activity) best = j
      anchors.push(best)
    }
    for (let b = 0; b < windows.length; b++) {
      const other = windows[b]
      if (
        !other.active ||
        Math.abs(b - a) < length ||
        (other.min < current.max && current.min < other.max)
      )
        continue
      let distance = 0
      for (const j of anchors) {
        const x = bars[a + j].coarse,
          y = bars[b + j].coarse
        for (let k = 0; k < x.length; k++) distance += (x[k] - y[k]) ** 2
      }
      if (shortlist.length === 12 && distance >= shortlist[11].distance) continue
      const idx = shortlist.findIndex((item) => item.distance > distance)
      shortlist.splice(idx < 0 ? shortlist.length : idx, 0, { b, distance })
      if (shortlist.length > 12) shortlist.pop()
    }
    let best = Math.max(0.72, self + 0.12)
    for (const { b } of shortlist) {
      const score = similarity(bars, a, b, length)
      if (score <= best) continue
      // A returning two-bar fragment alone does not make a repeated eight-bar phrase.
      const half = length / 2
      if (Math.min(similarity(bars, a, b, half), similarity(bars, a + half, b + half, half)) < 0.62)
        continue
      best = score
      result.repeatAt = bars[b].start
    }
  }
  return evidence
}
