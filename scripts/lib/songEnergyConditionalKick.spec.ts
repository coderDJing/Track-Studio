import { describe, expect, it } from 'vitest'
import { analyzeSongEnergyKickDrive } from '../../src/main/workers/songEnergyKickDrive'
import { compareConditionalKickDrive } from './songEnergyConditionalKick'

const rate = 16000
const times = Array.from({ length: 32 }, (_, i) => 0.5 + i * 0.5)
const measure = (amplitude: (beat: number, phase: number) => number) => {
  const samples = Float32Array.from({ length: 17 * rate }, (_, i) => {
    const beat = i / (rate * 0.5)
    return Math.sin((2 * Math.PI * 60 * i) / rate) * amplitude(Math.floor(beat), beat % 1)
  })
  const result = compareConditionalKickDrive(samples, times)!
  expect(result.baseline).toEqual(analyzeSongEnergyKickDrive(samples, times))
  return result
}

describe('conditional kick drive', () => {
  it('preserves four-on-the-floor and leaves sustained bass at the baseline', () => {
    const regular = measure((_, phase) => (phase < 0.16 ? 0.8 : 0.01))
    expect(regular.offbeatWeight).toBe(0)
    expect(regular.combined).toEqual(regular.baseline)
    const sustained = measure(() => 0.4)
    expect(sustained.combined.score).toBeCloseTo(sustained.baseline.score, 7)
  })

  it('requires repeated half-beat attacks on both sides', () => {
    const atHalf = (phase: number) => phase >= 0.5 && phase < 0.65
    const solitary = measure((beat, phase) => (beat === 9 && atHalf(phase) ? 0.9 : 0))
    expect(solitary.half.beats[8].score).toEqual(solitary.baseline.beats[8].score)
    const repeated = measure((beat, phase) => (beat % 2 === 1 && atHalf(phase) ? 0.9 : 0))
    expect(repeated.half.beats[8].score).toBeGreaterThan(30)
    expect(repeated.half.beats[0].score).toBe(repeated.baseline.beats[0].score)
  })

  it('recovers a repeated attack masked by a loud middle of the beat', () => {
    const masked = measure((beat, phase) =>
      beat % 2 === 1 && (phase < 0.16 || (phase >= 0.38 && phase < 0.82)) ? 0.8 : 0.01
    )
    expect(masked.relaxed.beats[8].score).toBeGreaterThan(masked.baseline.beats[8].score + 30)
  })
})
