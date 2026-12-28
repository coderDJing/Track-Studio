// pnpm exec vitest run scripts/lib/songEnergyLevelCandidate.spec.ts
import { describe, expect, it } from 'vitest'
import { rankChanges } from '../benchmark_song_energy_levels'
import { normalizeEnergyInputLevel } from '../../src/main/workers/songEnergyModel'
import { attenuateBass, compareEnergyLevels } from './songEnergyAuditControls'
import { measureCandidateLevel, normalizeCandidateLevel } from './songEnergyLevelCandidate'

const rate = 32000
const tone = (bass: number, mid: number, treble = 0) =>
  Float32Array.from({ length: rate * 6 }, (_, i) => {
    const t = (i * 2 * Math.PI) / rate
    return bass * Math.sin(60 * t) + mid * Math.sin(1000 * t) + treble * Math.sin(10000 * t)
  })

describe('offline normalization candidate', () => {
  it('distinguishes pulsed bass from a sustained tone with the same RMS without rewarding treble', () => {
    const steady = tone(0.25, 0.035)
    // Four complete 60 Hz cycles per burst repeated every 400 ms.
    const pulsed = Float32Array.from(steady, (_, i) => {
      const t = (2 * Math.PI * i) / rate
      const phase = (i % (rate * 0.4)) / rate
      const envelope = phase < 1 / 15 ? Math.sqrt(6) : 0
      return 0.25 * envelope * Math.sin(60 * t) + 0.035 * Math.sin(1000 * t)
    })
    const rms = (v: Float32Array) => Math.sqrt(v.reduce((sum, x) => sum + x * x, 0) / v.length)
    expect(rms(steady)).toBeCloseTo(rms(pulsed), 4)
    expect(measureCandidateLevel(steady, 'balanced').reductionDb).toBe(-4)
    expect(measureCandidateLevel(steady, 'guarded').reductionDb).toBe(0)
    // The IIR filter has a short startup transient even for a high tone.
    expect(measureCandidateLevel(tone(0, 0, 0.35), 'guarded').reductionDb).toBeCloseTo(0, 6)
    const active = measureCandidateLevel(pulsed, 'guarded')
    expect(active.reductionDb).toBeLessThan(-1)
    expect(active.reductionDb).toBeGreaterThanOrEqual(-2)
    const quiet = measureCandidateLevel(
      pulsed.map((x) => x * 0.5),
      'guarded'
    )
    expect(quiet.reductionDb).toBeCloseTo(active.reductionDb, 6)
    expect(quiet.gain * 0.5).toBeCloseTo(active.gain, 6)
  })

  it('applies a midrange cut after the broadband gain floor for quiet and loud copies', () => {
    const pcm = tone(0.55, 0.31)
    const loud = measureCandidateLevel(pcm, 'guarded')
    const quiet = measureCandidateLevel(
      pcm.map((x) => x * 10 ** (-12 / 20)),
      'guarded'
    )
    expect(loud.gain).toBeLessThan(0.22)
    expect(loud.gain).toBeCloseTo(quiet.gain * 10 ** (-12 / 20), 6)
    expect(loud.reductionDb).toBeLessThanOrEqual(6)
    const spike = pcm.slice()
    spike[100] = 9
    expect(normalizeCandidateLevel(spike, 'guarded')[100]).toBeLessThanOrEqual(0.980001)
  })

  it('keeps strict reversals, new ties and resolved ties separate', () => {
    const scores = [
      { before: 10, after: 20 },
      { before: 20, after: 15 },
      { before: 20, after: 20 }
    ]
    expect(rankChanges(scores)).toEqual({ comparable: 2, reversed: 1, merged: 1, separated: 1 })
  })

  it('bounds the two-sided mode for bass-only and midrange material', () => {
    const bass = tone(0.35, 0)
    expect(measureCandidateLevel(bass, 'balanced').reductionDb).toBe(-4)
    expect(measureCandidateLevel(tone(0, 0.25), 'balanced').reductionDb).toBe(6)
    const peak = bass.slice()
    peak[2] = 3
    expect(normalizeCandidateLevel(peak, 'balanced')[2]).toBeLessThanOrEqual(0.980001)
    const quiet = bass.map((v) => v * 0.5)
    const expected = normalizeCandidateLevel(bass, 'balanced')
    expect(
      normalizeCandidateLevel(quiet, 'balanced').every((v, i) => Math.abs(v - expected[i]) < 1e-6)
    ).toBe(true)
  })
  it('uses one gain without EQ, preserves the input and resists level compensation', () => {
    const raw = tone(0.36, 0.15, 0.05)
    const copy = raw.slice()
    const cut = attenuateBass(raw)
    const level = measureCandidateLevel(raw)
    const reduced = measureCandidateLevel(cut)
    const before = (s: Float32Array) => normalizeEnergyInputLevel(s, [0.22, 2.5], rate).loudnessDb
    expect(before(raw) - before(cut)).toBeGreaterThan(5)
    expect(20 * Math.log10(reduced.gain / level.gain)).toBeLessThan(1)
    const result = normalizeCandidateLevel(raw)
    for (let i = 0; i < raw.length; i += 1009) expect(result[i]).toBeCloseTo(raw[i] * level.gain, 6)
    expect(raw.every((x, i) => x === copy[i])).toBe(true)
  })

  it('leaves bass and upper treble alone, and bounds the correction for midrange-only audio', () => {
    for (const raw of [tone(0.3, 0), tone(0, 0, 0.3), tone(0.3, 0, 0.25)]) {
      expect(measureCandidateLevel(raw).reductionDb).toBe(0)
      const prod = normalizeEnergyInputLevel(raw, [0.22, 2.5], rate).samples
      const changed = normalizeCandidateLevel(raw)
      expect(changed.every((x, i) => Math.abs(x - prod[i]) < 1e-6)).toBe(true)
    }
    expect(measureCandidateLevel(tone(0, 0.25)).reductionDb).toBe(6)
  })

  it('keeps uniform attenuation stable while respecting peak and gain bounds', () => {
    const pcm = tone(0.32, 0.14, 0.03)
    const quiet = pcm.map((x) => x * 10 ** (-12 / 20))
    const reference = normalizeCandidateLevel(pcm)
    const result = normalizeCandidateLevel(quiet)
    expect(result.every((x, i) => Math.abs(x - reference[i]) < 1e-6)).toBe(true)
    const impulse = new Float32Array(rate + 1)
    impulse[rate] = 2
    expect(normalizeCandidateLevel(impulse)[rate]).toBeLessThanOrEqual(0.980001)
    expect(measureCandidateLevel(tone(0.0001, 0)).gain).toBe(2.5)
    expect(measureCandidateLevel(tone(0.99, 0)).gain).toBe(0.22)
    expect(measureCandidateLevel(new Float32Array(rate)).gain).toBe(1)
    expect(() => normalizeCandidateLevel(Float32Array.of(NaN))).toThrow()
  })

  it('scores both paths as v19 when the same normalizer is used', () => {
    const pulse = Float32Array.from(
      { length: rate * 16 },
      (_, i) => Math.sin((2 * Math.PI * 60 * i) / rate) * (0.5 - (0.4 * (i % 16000)) / 16000)
    )
    const result = compareEnergyLevels(
      pulse,
      { bpm: 120, firstBeatMs: 0 },
      (raw) => normalizeEnergyInputLevel(raw, [0.22, 2.5], rate).samples
    )
    expect(result).not.toBeNull()
    expect(result?.before).toEqual(result?.after)
  })
})
