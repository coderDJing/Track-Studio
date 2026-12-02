import {
  KICK_FRAME_MS,
  prepareSongEnergyKickDrive,
  type SongEnergyKickDrive
} from './songEnergyKickDrive'

const subdivisions = 8

// Compare the shape of consecutive 2- or 4-beat cycles. Removing each cycle's
// mean prevents a constant bass floor from looking like a repeating attack.
function cycleAgreement(envelope: Float64Array, begin: number, period: number) {
  const width = period * subdivisions
  const first = begin * subdivisions
  if (first < 0 || first + 2 * width > envelope.length) return 0
  let sumA = 0
  let sumB = 0
  let squaresA = 0
  let squaresB = 0
  let product = 0
  for (let i = first; i < first + width; i++) {
    const a = envelope[i]
    const b = envelope[i + width]
    sumA += a
    sumB += b
    squaresA += a * a
    squaresB += b * b
    product += a * b
  }
  const norm = Math.sqrt(
    Math.max(0, squaresA - (sumA * sumA) / width) * Math.max(0, squaresB - (sumB * sumB) / width)
  )
  if (norm <= 1e-12) return 0
  return Math.max(0, Math.min(1, 2 * ((product - (sumA * sumB) / width) / norm) - 1))
}

export const getSteadyOffbeatWeight = (beats: readonly { score: number; offbeat?: number }[]) => {
  const windowSize = 16
  if (beats.length < windowSize) return 0.5
  const strengths = beats
    .flatMap(({ score, offbeat }) => [score, offbeat ?? score])
    .sort((a, b) => a - b)
  const position = 0.85 * (strengths.length - 1)
  const lo = Math.floor(position)
  const p85 = strengths[lo] + (position - lo) * (strengths[Math.ceil(position)] - strengths[lo])
  const threshold = Math.max(1, p85 / 4)
  const histogram = new Uint32Array(windowSize + 1)
  const recent = new Uint8Array(windowSize)
  let hits = 0
  for (let i = 0; i < beats.length; i++) {
    const { score, offbeat } = beats[i]
    const slot = i % windowSize
    hits -= recent[slot]
    recent[slot] = Number(score >= threshold && score > (offbeat ?? score))
    hits += recent[slot]
    if (i + 1 >= windowSize) histogram[hits]++
  }
  // Use the 80th percentile of window hit counts to retain steady kicks through quieter passages.
  let rank = Math.ceil(0.8 * (beats.length - windowSize + 1))
  let typicalHits = 0
  while (rank > histogram[typicalHits]) {
    rank -= histogram[typicalHits]
    typicalHits++
  }
  return 0.5 * Math.max(0, Math.min(1, (12 - typicalHits) / 6))
}

// A half-beat is measured only to identify recordings dominated by a steady on-beat kick.
// Only evidence at the original beat positions contributes to the production score.
export function prepareConditionalKickPattern(samples: Float32Array, times: readonly number[]) {
  const prepared = prepareSongEnergyKickDrive(samples, times)
  const baseline = prepared?.score()
  if (!prepared || !baseline) return null
  const midpoints = times.map((t, i) =>
    i + 1 < times.length ? (t + times[i + 1]) / 2 : t + (t - times[i - 1]) / 2
  )
  const halfGrid = prepared.scoreOnGrid(midpoints)
  const halfByTime = new Map(halfGrid?.beats.map((b) => [b.timeSeconds, b.score]))
  const indices = new Map(times.map((t, i) => [t, i]))
  const half = new Float64Array(times.length)
  const beats = baseline.beats.map((b) => {
    const i = indices.get(b.timeSeconds)!
    const offbeat = halfByTime.get(midpoints[i])
    half[i] = offbeat ?? 0
    return { ...b, offbeat }
  })
  const offbeatWeight = getSteadyOffbeatWeight(beats)
  const base = { baseline, offbeatWeight, half, indices }
  if (!offbeatWeight) return { ...base, relaxed: baseline, repeatedSupport: null }

  const before = prepared.score({ contrastReference: 'before-onset' })!
  const recovery = new Float64Array(times.length)
  baseline.beats.forEach((b, j) => {
    recovery[indices.get(b.timeSeconds)!] = Math.max(0, before.beats[j].score - b.score)
  })
  const envelope = new Float64Array((times.length - 1) * subdivisions)
  const frame = (seconds: number) =>
    Math.max(
      0,
      Math.min(prepared.lowPower.length - 1, Math.round((seconds * 1000) / KICK_FRAME_MS))
    )
  for (let i = 0; i + 1 < times.length; i++) {
    const step = (times[i + 1] - times[i]) / subdivisions
    for (let part = 0; part < subdivisions; part++) {
      const start = frame(times[i] + part * step)
      const end = frame(times[i] + (part + 1) * step)
      if (end > start)
        envelope[i * subdivisions + part] = Math.sqrt(
          Math.max(0, (prepared.lowPower[end] - prepared.lowPower[start]) / (end - start))
        )
    }
  }

  const repeatedSupport = (scores: Float64Array, i: number) => {
    let support = 0
    for (const lag of [2, 4]) {
      if (i < lag || i + lag >= times.length - 1) continue
      const agreement = cycleAgreement(envelope, i - lag, lag)
      support = Math.max(support, agreement * Math.min(scores[i - lag], scores[i], scores[i + lag]))
    }
    return support
  }
  const relaxedBeats = baseline.beats.map(({ timeSeconds, score }) => ({
    timeSeconds,
    score: score + 2 * offbeatWeight * repeatedSupport(recovery, indices.get(timeSeconds)!)
  }))
  const relaxed: SongEnergyKickDrive = {
    beats: relaxedBeats,
    score: relaxedBeats.reduce((sum, beat) => sum + beat.score, 0) / relaxedBeats.length
  }
  return { ...base, relaxed, repeatedSupport }
}

export const analyzeSongEnergyRelaxedKickDrive = (
  samples: Float32Array,
  times: readonly number[]
) => prepareConditionalKickPattern(samples, times)?.relaxed ?? null
