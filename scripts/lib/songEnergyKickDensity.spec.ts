import { expect, it } from 'vitest'
import {
  FRAME_HOP_SIZE,
  MEL_BAND_COUNT,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from '../../src/main/workers/songEnergyMel'
import {
  isKickDensityModel,
  isKickSourceShareModel,
  predictSongKickDensity,
  scoreAttackSupportedDensity,
  scoreSourceWeightedDensity
} from './songEnergyKickDensity'

it('counts both slots in a variable-length beat and preserves attacks without a complete interval', () => {
  const mel = { frameCount: 100, frames: new Float32Array(100 * MEL_BAND_COUNT) }
  const original = {
    score: 20,
    beats: [0.1, 0.7, 1.1].map((timeSeconds) => ({ timeSeconds, score: 20 }))
  }
  const constant = (p: number) => ({
    coefficients: Array<number>(48).fill(0),
    intercept: Math.log(p / (1 - p))
  })
  const model = { on: constant(0.8), off: constant(0.4) }
  const grid = original.beats.map((b) => b.timeSeconds)
  const r = predictSongKickDensity(mel, original, grid, 0.5, model)
  expect(r.slots.map((s) => s.off)).toEqual([(0.1 + 0.7) / 2, (0.7 + 1.1) / 2])
  expect(r.beats.map((b) => b.score)).toEqual([40, 40, 20])
  expect(r.score).toBeCloseTo(100 / 3)
  expect(predictSongKickDensity(mel, original, grid, 0, model).beats).toEqual(original.beats)
  const attacks = {
    score: 20,
    beats: grid.map((timeSeconds, i) => ({ timeSeconds, score: i === 0 ? 60 : 20 }))
  }
  const supported = scoreAttackSupportedDensity(original, attacks, r, 0.5)
  expect(supported.beats[0].score).toBe(40)
  expect(supported.beats[1].score).toBeCloseTo(10 + Math.sqrt(60 * 20) / 2)
  expect(supported.beats[2]).toEqual(original.beats[2])
  const relative = scoreAttackSupportedDensity(original, attacks, r, 0.5, 'relative-capped')
  expect(relative.beats[0].score).toBe(40)
  expect(relative.beats[1].score).toBeCloseTo(10 + Math.sqrt((60 * 100 * 20) / 48) / 2)
  const protectedHits = scoreAttackSupportedDensity(
    original,
    attacks,
    r,
    0.5,
    'confidence-weighted'
  )
  expect(protectedHits.beats[0].score).toBe(40)
  expect(protectedHits.beats[1].score).toBeCloseTo(relative.beats[1].score * 0.2 + 40 * 0.8)
  expect(protectedHits.beats[2]).toEqual(original.beats[2])
  const offbeatHits = { ...r, on: r.off, off: r.on }
  expect(
    scoreAttackSupportedDensity(original, attacks, offbeatHits, 0.5, 'confidence-weighted')
  ).toEqual(protectedHits)
  expect(scoreAttackSupportedDensity(original, attacks, r, 0)).toBe(original)
  expect(() => scoreAttackSupportedDensity(original, { ...attacks, beats: [] }, r, 0.5)).toThrow(
    'grids differ'
  )
})

it('uses each slot’s drum share for its own hit and clamps linear predictions', () => {
  const mel = { frameCount: 140, frames: new Float32Array(140 * MEL_BAND_COUNT) }
  const offFrame = Math.round((0.5 * SONG_ENERGY_MODEL_SAMPLE_RATE) / FRAME_HOP_SIZE)
  for (let i = offFrame; i < offFrame + 2; i++)
    mel.frames.fill(10, i * MEL_BAND_COUNT, (i + 1) * MEL_BAND_COUNT)
  const original = { score: 30, beats: [{ timeSeconds: 0.2, score: 30 }] }
  const logits = { coefficients: Array<number>(48).fill(0), intercept: 0 }
  const prediction = predictSongKickDensity(mel, original, [0.2, 0.8], 1, {
    on: logits,
    off: logits
  })
  prediction.on[0] = 80
  prediction.off[0] = 10
  const model = { ...logits, kind: 'kick-source-share-v1' as const, trainingMean: 0.5 }
  model.coefficients[16] = 1 // First frequency band at the event.
  expect(isKickSourceShareModel(model)).toBe(true)
  expect(isKickSourceShareModel(logits)).toBe(false)
  expect(isKickSourceShareModel({ ...model, trainingMean: 0 })).toBe(false)
  expect(scoreSourceWeightedDensity(mel, original, prediction, 1, model).score).toBe(5)
  expect(scoreSourceWeightedDensity(mel, original, prediction, 0.5, model).score).toBe(17.5)
  expect(scoreSourceWeightedDensity(mel, original, prediction, 0, model)).toBe(original)
  expect(
    scoreSourceWeightedDensity(mel, original, prediction, 1, model, 'training-mean').score
  ).toBe(10)
  prediction.off[0] = 95
  expect(
    scoreSourceWeightedDensity(mel, original, prediction, 1, model, 'training-mean').score
  ).toBe(50)
})

it('applies the rectifier only inside the on-beat model and rejects mismatched hidden weights', () => {
  const unit = (intercept: number) => ({ coefficients: Array<number>(48).fill(0), intercept })
  const on = {
    activation: 'relu' as const,
    hidden: [unit(-10), unit(2)],
    coefficients: [20, 0.5],
    intercept: -1
  }
  const model = { on, off: unit(Math.log(3)) }
  expect(isKickDensityModel(model)).toBe(true)
  expect(isKickDensityModel({ ...model, on: { ...on, coefficients: [1] } })).toBe(false)
  const mel = { frameCount: 100, frames: new Float32Array(100 * MEL_BAND_COUNT) }
  const r = predictSongKickDensity(
    mel,
    { score: 0, beats: [{ timeSeconds: 0.2, score: 0 }] },
    [0.2, 0.8],
    1,
    model
  )
  expect(r.on[0]).toBe(50)
  expect(r.off[0]).toBeCloseTo(75)
  const source = { ...on, kind: 'kick-source-share-mlp-v1' as const, trainingMean: 0.5 }
  expect(isKickSourceShareModel(source)).toBe(true)
  expect(isKickSourceShareModel({ ...source, coefficients: [1] })).toBe(false)
  const original = { score: 0, beats: [{ timeSeconds: 0.2, score: 0 }] }
  expect(scoreSourceWeightedDensity(mel, original, r, 1, source).score).toBeCloseTo(31.25)
  expect(
    scoreSourceWeightedDensity(mel, original, r, 1, source, 'training-mean').score
  ).toBeCloseTo(62.5)
})
