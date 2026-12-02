import { predictOffbeatEnvelopes, type OffbeatEnvelopeModel } from './songEnergyOffbeatEnvelope'

// Nine samples cover half a beat, centered on the offbeat.
const width = 9
const center = 4

export function scoreRecurringOffbeatPeaks(probabilities: Float64Array, matchPhase = true) {
  if (probabilities.length % width !== 0) throw new Error('Incomplete offbeat phase profile')
  const count = probabilities.length / width
  const phases = new Int8Array(count)
  const strengths = new Float64Array(count)
  const strictPeaks = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const start = i * width
    let best = center
    for (let j = 0; j < width; j++) {
      const difference = probabilities[start + j] - probabilities[start + best]
      if (difference > 0 || (difference === 0 && Math.abs(j - center) < Math.abs(best - center))) {
        best = j
      }
    }
    phases[i] = best - center
    const floor = Math.max(probabilities[start], probabilities[start + width - 1])
    strictPeaks[i] = Math.max(0, probabilities[start + center] - floor)
    if (Math.abs(phases[i]) <= 2) strengths[i] = Math.max(0, probabilities[start + best] - floor)
  }
  return strictPeaks.map((strictPeak, i) => {
    let support = 0
    for (const lag of [4, 8]) {
      if (i < lag || i + lag >= count) continue
      if (
        matchPhase &&
        (Math.abs(phases[i] - phases[i - lag]) > 1 || Math.abs(phases[i] - phases[i + lag]) > 1)
      )
        continue
      support = Math.max(support, Math.min(strengths[i - lag], strengths[i], strengths[i + lag]))
    }
    return Math.max(strictPeak, Math.min(probabilities[i * width + center], support))
  })
}

export function predictRecurringOffbeats(
  mel: Parameters<typeof predictOffbeatEnvelopes>[0],
  beatTimes: readonly number[],
  midpoints: readonly number[],
  model: OffbeatEnvelopeModel,
  matchPhase = true
) {
  if (beatTimes.length !== midpoints.length) throw new Error('Offbeat grid length mismatch')
  const positions = midpoints.flatMap((mid, i) => {
    const step = (mid - beatTimes[i]) / 8
    return Array.from({ length: width }, (_, j) => mid + (j - center) * step)
  })
  return scoreRecurringOffbeatPeaks(predictOffbeatEnvelopes(mel, positions, model), matchPhase)
}
