import type { SongEnergyKickDrive } from '../../src/main/workers/songEnergyKickDrive'
import {
  extractOffbeatEnvelopes,
  isOffbeatEnvelopeModel,
  predictOffbeatEnvelopes,
  type OffbeatEnvelopeModel
} from './songEnergyOffbeatEnvelope'

type HiddenOnsetModel = {
  activation: 'relu'
  hidden: OffbeatEnvelopeModel[]
  coefficients: number[]
  intercept: number
}
export type KickDensityModel = {
  on: OffbeatEnvelopeModel | HiddenOnsetModel
  off: OffbeatEnvelopeModel
}

export type KickSourceShareModel = { trainingMean: number } & (
  | (OffbeatEnvelopeModel & { kind: 'kick-source-share-v1' })
  | (HiddenOnsetModel & { kind: 'kick-source-share-mlp-v1' })
)

export function isKickSourceShareModel(value: unknown): value is KickSourceShareModel {
  return (
    !!value &&
    typeof value === 'object' &&
    'kind' in value &&
    'trainingMean' in value &&
    typeof value.trainingMean === 'number' &&
    value.trainingMean > 0 &&
    value.trainingMean <= 1 &&
    ((value.kind === 'kick-source-share-v1' && isOffbeatEnvelopeModel(value)) ||
      (value.kind === 'kick-source-share-mlp-v1' && isHiddenModel(value)))
  )
}

export function isKickDensityModel(value: unknown): value is KickDensityModel {
  if (
    !value ||
    typeof value !== 'object' ||
    !('on' in value) ||
    !('off' in value) ||
    !isOffbeatEnvelopeModel(value.off)
  )
    return false
  const head = value.on
  if (!head || typeof head !== 'object') return false
  if (!('hidden' in head)) return isOffbeatEnvelopeModel(head)
  return isHiddenModel(head)
}

function isHiddenModel(head: unknown): head is HiddenOnsetModel {
  return (
    !!head &&
    typeof head === 'object' &&
    'hidden' in head &&
    'activation' in head &&
    head.activation === 'relu' &&
    Array.isArray(head.hidden) &&
    head.hidden.length > 0 &&
    head.hidden.every(isOffbeatEnvelopeModel) &&
    'coefficients' in head &&
    Array.isArray(head.coefficients) &&
    head.coefficients.length === head.hidden.length &&
    head.coefficients.every(Number.isFinite) &&
    'intercept' in head &&
    Number.isFinite(head.intercept)
  )
}

function project(features: Float32Array, i: number, unit: OffbeatEnvelopeModel) {
  let sum = unit.intercept
  const columns = unit.coefficients.length
  for (let k = 0; k < columns; k++) sum += unit.coefficients[k] * features[i * columns + k]
  return sum
}

function hiddenLogOdds(features: Float32Array, i: number, model: HiddenOnsetModel) {
  let logOdds = model.intercept
  for (const [j, unit] of model.hidden.entries())
    logOdds += model.coefficients[j] * Math.max(0, project(features, i, unit))
  return logOdds
}

function predictOnsets(
  mel: Parameters<typeof extractOffbeatEnvelopes>[0],
  times: number[],
  model: KickDensityModel['on']
) {
  if (!('hidden' in model)) return predictOffbeatEnvelopes(mel, times, model)
  const features = extractOffbeatEnvelopes(mel, times)
  return Float64Array.from(
    times,
    (_, i) => 100 / (1 + Math.exp(-hiddenLogOdds(features, i, model)))
  )
}

export function getKickDensitySlots(original: SongEnergyKickDrive, grid: readonly number[]) {
  const nextBeat = new Map(grid.slice(0, -1).map((time, i) => [time, grid[i + 1]]))
  return original.beats.flatMap(({ timeSeconds }, index) => {
    const end = nextBeat.get(timeSeconds)
    return end !== undefined && end > timeSeconds
      ? [{ index, on: timeSeconds, off: (timeSeconds + end) / 2 }]
      : []
  })
}

// One possible hit on the beat and one halfway through it. Each contributes half the
// maximum density. The acoustic score still measures the strength of the attacks.
export function predictSongKickDensity(
  mel: Parameters<typeof predictOffbeatEnvelopes>[0],
  original: SongEnergyKickDrive,
  grid: readonly number[],
  weight: number,
  model: KickDensityModel
) {
  if (!Number.isFinite(weight) || weight < 0 || weight > 1)
    throw new Error('Invalid density weight')
  const slots = getKickDensitySlots(original, grid)
  const on = predictOnsets(
    mel,
    slots.map((s) => s.on),
    model.on
  )
  const off = predictOffbeatEnvelopes(
    mel,
    slots.map((s) => s.off),
    model.off
  )
  const beats = original.beats.slice()
  slots.forEach((slot, i) => {
    const beat = original.beats[slot.index]
    const density = (on[i] + off[i]) / 2
    beats[slot.index] = { ...beat, score: beat.score + weight * (density - beat.score) }
  })
  const score = beats.length
    ? beats.reduce((sum, beat) => sum + beat.score, 0) / beats.length
    : original.score
  return { slots, on, off, beats, score }
}

// Scale each predicted hit by the estimated fraction of drum energy in its own slot.
// Both source regressors use the same centered Mel features as the onset models.
export function scoreSourceWeightedDensity(
  mel: Parameters<typeof extractOffbeatEnvelopes>[0],
  original: SongEnergyKickDrive,
  prediction: ReturnType<typeof predictSongKickDensity>,
  weight: number,
  model: KickSourceShareModel,
  normalization: 'raw' | 'training-mean' = 'raw'
): SongEnergyKickDrive {
  if (!Number.isFinite(weight) || weight < 0 || weight > 1)
    throw new Error('Invalid density weight')
  if (!weight || !prediction.slots.length) return original
  const times = prediction.slots.flatMap(({ on, off }) => [on, off])
  const features = extractOffbeatEnvelopes(mel, times)
  const reference = normalization === 'training-mean' ? model.trainingMean : 1
  const weightedHit = (slot: number, probability: number) => {
    const share =
      model.kind === 'kick-source-share-mlp-v1'
        ? 1 / (1 + Math.exp(-hiddenLogOdds(features, slot, model)))
        : Math.max(0, Math.min(1, project(features, slot, model)))
    return Math.min(100, (probability * share) / reference)
  }
  const beats = original.beats.slice()
  for (const [i, slot] of prediction.slots.entries()) {
    const beat = original.beats[slot.index]
    if (!beat || beat.timeSeconds !== slot.on) throw new Error('Source and density grids differ')
    const density =
      (weightedHit(2 * i, prediction.on[i]) + weightedHit(2 * i + 1, prediction.off[i])) / 2
    beats[slot.index] = { ...beat, score: beat.score + weight * (density - beat.score) }
  }
  return { beats, score: beats.reduce((sum, beat) => sum + beat.score, 0) / beats.length }
}

export function scoreAttackSupportedDensity(
  original: SongEnergyKickDrive,
  strongest: SongEnergyKickDrive,
  prediction: ReturnType<typeof predictSongKickDensity>,
  weight: number,
  support: 'absolute' | 'relative-capped' | 'confidence-weighted' = 'absolute'
): SongEnergyKickDrive {
  if (!Number.isFinite(weight) || weight < 0 || weight > 1)
    throw new Error('Invalid density weight')
  if (weight === 0) return original
  const beats = original.beats.slice()
  let reference = 100
  if (support !== 'absolute' && strongest.beats.length) {
    const ordered = strongest.beats.map((b) => b.score).sort((a, b) => a - b)
    const position = 0.85 * (ordered.length - 1)
    const lo = Math.floor(position)
    reference = Math.max(
      1,
      ordered[lo] + (position - lo) * (ordered[Math.ceil(position)] - ordered[lo])
    )
  }
  for (const [i, slot] of prediction.slots.entries()) {
    const beat = beats[slot.index]
    const attack = strongest.beats[slot.index]
    if (!beat || beat.timeSeconds !== slot.on || attack?.timeSeconds !== slot.on)
      throw new Error('Attack and density grids differ')
    const density = (prediction.on[i] + prediction.off[i]) / 2
    let evidence = Math.sqrt(density * attack.score)
    if (support !== 'absolute') {
      const relativeAttack = Math.min(100, (100 * attack.score) / reference)
      evidence = Math.min(density, Math.sqrt(density * relativeAttack))
      if (support === 'confidence-weighted') {
        // A confident detection in either slot protects a quiet hit from the attack penalty.
        const confidence = Math.max(prediction.on[i], prediction.off[i]) / 100
        evidence += confidence * (density - evidence)
      }
    }
    beats[slot.index] = { ...beat, score: beat.score + weight * (evidence - beat.score) }
  }
  return {
    beats,
    score: beats.length ? beats.reduce((sum, b) => sum + b.score, 0) / beats.length : original.score
  }
}
