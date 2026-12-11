import { average } from './openingCues'
import type { TrackFeatures } from './trackFeatures'
import type { StructureKernels } from './dspKernels'

function halfBarSpectra(f: TrackFeatures, dsp: StructureKernels) {
  const { position, offsetMs, bpm, rate, frames, count } = f.clock
  const bandRate = rate / 8,
    step = (60 / bpm) * bandRate
  const origin = Math.trunc(offsetMs * 0.001 * bandRate + 0.5)
  const sampleAt = (beat: number) => Math.trunc(beat * step + origin + 1.5) - 1
  const capacity = 4 * Math.ceil(step) + 4097
  const rows = 2 * Math.floor((count - position + 1) / 4)
  const spectra = new Float64Array(rows * 2048)
  const batch = new Float64Array(16 * 4096)
  let filled = 0,
    stored = 0,
    cursor = 0
  const flush = () => {
    if (!filled) return
    spectra.set(dsp.structureSpectra(batch.subarray(0, filled * 4096)), stored * 2048)
    stored += filled
    filled = 0
    batch.fill(0)
  }
  const addWindow = (start: number, end: number, valid: boolean) => {
    if (valid && start >= 0 && end > start)
      batch.set(f.midrange.subarray(start, Math.min(end, start + 4096)), filled * 4096)
    if (++filled === 16) flush()
  }
  for (const span of f.spans) {
    const pickup = cursor === 0 ? position - 1 : 0
    const groups = Math.floor((span - pickup) / 4)
    const right = cursor + span < count ? sampleAt(cursor + span) : Math.floor(frames / 8)
    for (let g = 0; g < groups; g++) {
      const beat = cursor + pickup + g * 4,
        start = sampleAt(beat),
        next = sampleAt(beat + 2)
      const end = Math.min(
        right,
        start + capacity,
        g + 1 < groups ? sampleAt(beat + 4) : Infinity,
        f.midrange.length
      )
      addWindow(start, end, true)
      addWindow(next, end, next >= start && next + 4096 <= start + capacity)
    }
    cursor += span
  }
  flush()
  if (stored !== rows) throw new Error('Incomplete half-bar spectral profile')
  return spectra
}

function sectionSimilarities(f: TrackFeatures, starts: number[], dsp: StructureKernels) {
  const spectra = halfBarSpectra(f, dsp)
  const rows = spectra.length / 2048
  const row = [...starts, f.clock.count].map((beat) =>
    Math.max(1, Math.trunc((beat - f.clock.position) * 0.5 + 1))
  )
  const scores = starts.map(() => new Float64Array(starts.length))
  const positive: number[] = []
  for (let i = 0; i + 1 < starts.length; i++) {
    const pairs: number[] = [],
      lengths: number[] = []
    for (let j = i + 1; j < starts.length; j++) {
      const n =
        row[i] < row[j]
          ? Math.max(0, Math.min(row[i + 1] - row[i], row[j + 1] - row[j], rows - row[j]))
          : 0
      for (let k = 0; k < n; k++) pairs.push(row[i] + k, row[j] + k)
      lengths.push(n)
    }
    if (!pairs.length) continue
    const similarity = dsp.structureCompareSpectra(spectra, 2048, Uint32Array.from(pairs))
    let offset = 0
    lengths.forEach((n, k) => {
      if (!n) return
      let sum = 0
      for (let p = 0; p < n; p++) sum += similarity[offset++]
      const score = sum / n
      scores[i][i + k + 1] = score
      if (score > 0) positive.push(score)
    })
  }
  const mean = average(positive)
  const variance = positive.reduce((v, s) => v + (s - mean) * (s - mean), 0)
  const cutoff =
    mean + (positive.length > 1 ? Math.sqrt(variance / (positive.length - 1)) : variance)
  return scores.map((row) => row.map((score) => Number(score >= cutoff)))
}

export function labelRepeatedSections(
  f: TrackFeatures,
  starts: number[],
  roles: number[],
  dsp: StructureKernels
) {
  if (starts.length === 1) return [10]
  const similar = sectionSimilarities(f, starts, dsp)
  const labels = roles.slice()
  const cleared = new Set<number>()
  for (let i = 0; i + 1 < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++)
      if (similar[i][j]) {
        const bridge =
          labels[i] === 50 && labels[j] === 40 ? i : labels[i] === 40 && labels[j] === 50 ? j : -1
        if (bridge >= 0) {
          labels[bridge] = 0
          cleared.add(bridge)
        }
      }
  }
  let verse = 61
  for (let i = 0; i + 1 < labels.length; i++) {
    let created = false
    for (let j = i + 1; j < labels.length; j++) {
      if (!similar[i][j]) continue
      if (!labels[i] && !labels[j]) {
        labels[i] = labels[j] = verse
        created = true
      } else {
        const dest = labels[i] ? j : i
        const role = labels[i] || labels[j]
        if (!labels[dest] && role !== 10 && role !== 50 && !(role === 40 && cleared.has(dest)))
          labels[dest] = role
      }
    }
    if (created) verse++
  }
  const last = labels.length - 1
  if (labels[last] !== 40) labels[last] = 60
  for (let i = 1; i < last; i++) if (!labels[i]) labels[i] = verse++
  return labels
}
