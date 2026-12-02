import { describe, expect, it } from 'vitest'
import { analyzeSongEnergyKickDrive } from '../../src/main/workers/songEnergyKickDrive'
import { compareKickOffbeatWeights, getSteadyOffbeatWeight } from './songEnergyKickOffbeatCandidate'

const times = Array.from({ length: 25 }, (_, i) => 0.5 + i * 0.5)
const measure = (
  hits: number[],
  onBeatHits: number[] = [],
  predictOffbeats?: (midpoints: readonly number[]) => Float64Array
) => {
  const samples = new Float32Array(14 * 16000)
  const attacks = [...hits.map((i) => times[i] + 0.25), ...onBeatHits.map((i) => times[i])]
  for (const time of attacks) {
    const start = Math.round(time * 16000)
    for (let s = 0; s < 1280; s++) {
      samples[start + s] =
        0.75 * Math.exp((-18 * s) / 16000) * Math.sin((2 * Math.PI * 60 * s) / 16000)
    }
  }
  const original = analyzeSongEnergyKickDrive(samples, times)!
  return { original, ...compareKickOffbeatWeights(samples, times, original, predictOffbeats) }
}

describe('offline offbeat repetition weighting', () => {
  it('protects a quiet four-on-the-floor pattern relative to the track level', () => {
    const regular = Array.from({ length: 64 }, (_, i) => ({ score: i < 32 ? 8 : 0, offbeat: 1 }))
    expect(getSteadyOffbeatWeight(regular)).toBe(0)
    const sparse = regular.map(() => ({ score: 4, offbeat: 8 }))
    expect(getSteadyOffbeatWeight(sparse)).toBe(0.5)
    const partial = Array.from({ length: 16 }, (_, i) => ({ score: i < 9 ? 8 : 0, offbeat: 1 }))
    expect(getSteadyOffbeatWeight(partial)).toBe(0.25)
    expect(getSteadyOffbeatWeight(partial.slice(0, 15))).toBe(0.5)
  })
  it('preserves a strong downbeat between two offbeat accents when only filling missing hits', () => {
    const r = measure([6, 10], [8])
    expect(r.original.beats[8].score).toBeGreaterThan(80)
    expect(r.repeated.beats[8].score).toBeLessThan(r.original.beats[8].score)
    expect(r.repeatedFill.beats[8].score).toEqual(r.original.beats[8].score)
  })
  it('skips envelope prediction on steady tracks and fills sparse beats at the chosen weight', () => {
    const regular = measure(
      [],
      times.map((_, i) => i),
      () => {
        throw new Error('unexpected envelope prediction')
      }
    )
    expect(regular.steadyEnvelope).toBe(regular.original)
    const sparse = measure([], [], (midpoints) => new Float64Array(midpoints.length).fill(80))
    expect(sparse.steadyOffbeatWeight).toBe(0.5)
    expect(sparse.steadyEnvelope?.beats[8].score).toBe(40)
  })
  it('does not let an isolated offbeat provide its own repetition evidence', () => {
    const r = measure([8])
    expect(r.fixed.beats[8].score).toBeGreaterThan(30)
    expect(r.repeated.beats[8].score).toBeCloseTo(r.original.beats[8].score, 8)
  })

  it('recognizes alternate-beat repetition without wrapping support across track edges', () => {
    const r = measure([0, 2, 4, 6, 8, 10, 12, 22])
    expect(r.repeated.beats[6].score).toBeGreaterThan(30)
    expect(r.repeated.beats[0].score).toBeCloseTo(r.original.beats[0].score, 8)
    expect(r.repeated.beats[22].score).toBeCloseTo(r.original.beats[22].score, 8)
    expect(r.meanWeight).toBeGreaterThan(0)
    expect(r.meanWeight).toBeLessThan(0.5)
    expect(r.matchedWeight.beats[6].score).toBeLessThan(r.repeated.beats[6].score)
    expect(r.repeated.beats.map((b) => b.timeSeconds)).toEqual(
      r.original.beats.map((b) => b.timeSeconds)
    )
  })
})
