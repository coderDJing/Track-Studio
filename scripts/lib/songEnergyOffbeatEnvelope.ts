import {
  FRAME_HOP_SIZE,
  MEL_BAND_COUNT,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from '../../src/main/workers/songEnergyMel'

export const offbeatMelBandEdges = [0, 2, 4, 8, 14, 27, 48, 72, MEL_BAND_COUNT] as const
export const offbeatMelFrameEdges = [-6, -3, 0, 2, 4, 7, 11] as const

// Each row describes a single midpoint, including the lead-in, attack and decay.
// Per-band track centering lets the classifier compare local changes across different mixes.
export function extractOffbeatEnvelopes(
  mel: { frames: Float32Array; frameCount: number },
  midpoints: readonly number[]
) {
  const bands = offbeatMelBandEdges.length - 1
  const columns = bands * (offbeatMelFrameEdges.length - 1)
  const output = new Float32Array(midpoints.length * columns)
  const { frames, frameCount } = mel
  if (frameCount <= 0 || frames.length !== frameCount * MEL_BAND_COUNT) {
    throw new Error('Invalid Mel frame dimensions')
  }
  const sums = new Float64Array((frameCount + 1) * bands)
  for (let frame = 0; frame < frameCount; frame++) {
    for (let band = 0; band < bands; band++) {
      const left = offbeatMelBandEdges[band]
      const right = offbeatMelBandEdges[band + 1]
      let sum = 0
      for (let bin = left; bin < right; bin++) sum += frames[frame * MEL_BAND_COUNT + bin]
      sums[(frame + 1) * bands + band] = sums[frame * bands + band] + sum / (right - left)
    }
  }
  let index = 0
  const hopSeconds = FRAME_HOP_SIZE / SONG_ENERGY_MODEL_SAMPLE_RATE
  for (const seconds of midpoints) {
    const center = Math.round(seconds / hopSeconds)
    for (let slice = 0; slice < offbeatMelFrameEdges.length - 1; slice++) {
      const start = Math.min(frameCount - 1, Math.max(0, center + offbeatMelFrameEdges[slice]))
      const end = Math.max(
        start + 1,
        Math.min(frameCount, center + offbeatMelFrameEdges[slice + 1])
      )
      for (let band = 0; band < bands; band++) {
        const local = (sums[end * bands + band] - sums[start * bands + band]) / (end - start)
        output[index++] = local - sums[frameCount * bands + band] / frameCount
      }
    }
  }
  return output
}

export type OffbeatEnvelopeModel = { coefficients: number[]; intercept: number }

export function isOffbeatEnvelopeModel(value: unknown): value is OffbeatEnvelopeModel {
  if (typeof value !== 'object' || value === null) return false
  const model = value as Partial<OffbeatEnvelopeModel>
  const columns = (offbeatMelBandEdges.length - 1) * (offbeatMelFrameEdges.length - 1)
  return (
    Number.isFinite(model.intercept) &&
    Array.isArray(model.coefficients) &&
    model.coefficients.length === columns &&
    model.coefficients.every(Number.isFinite)
  )
}

export function predictOffbeatEnvelopes(
  mel: Parameters<typeof extractOffbeatEnvelopes>[0],
  midpoints: readonly number[],
  model: OffbeatEnvelopeModel
) {
  const columns = (offbeatMelBandEdges.length - 1) * (offbeatMelFrameEdges.length - 1)
  const features = extractOffbeatEnvelopes(mel, midpoints)
  return Float64Array.from(midpoints, (_, i) => {
    let logOdds = model.intercept
    for (let j = 0; j < columns; j++) logOdds += features[i * columns + j] * model.coefficients[j]
    return 100 / (1 + Math.exp(-logOdds))
  })
}

// A sixteenth note on each side supplies a local reference for sustained sounds.
export function predictOffbeatPeaks(
  mel: Parameters<typeof extractOffbeatEnvelopes>[0],
  beatTimes: readonly number[],
  midpoints: readonly number[],
  model: OffbeatEnvelopeModel
) {
  if (beatTimes.length !== midpoints.length) throw new Error('Offbeat grid length mismatch')
  const positions = midpoints.flatMap((mid, i) => {
    const step = (mid - beatTimes[i]) / 2
    return [mid - step, mid, mid + step]
  })
  const probabilities = predictOffbeatEnvelopes(mel, positions, model)
  return Float64Array.from(midpoints, (_, i) => {
    const j = i * 3
    return Math.max(0, probabilities[j + 1] - Math.max(probabilities[j], probabilities[j + 2]))
  })
}
