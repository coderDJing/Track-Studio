import { describe, expect, it } from 'vitest'
import { analyzeSongEnergyKickDrive, prepareSongEnergyKickDrive } from './songEnergyKickDrive'
import {
  buildSongEnergyKickDriveCandidateScore,
  compareSongEnergyKickDrive
} from './songEnergyKickDriveComparison'
import { buildKickPercussiveWeights } from './songEnergyKickHpss'
import { SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

const sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
const beatSeconds = 0.5
const beatTimes = Array.from({ length: 33 }, (_, index) => (index + 1) * beatSeconds)

const makeLowFrequencySignal = (accent: (seconds: number, beat: number) => number) =>
  Float32Array.from({ length: 17 * sampleRate }, (_, index) => {
    const seconds = index / sampleRate
    return (
      Math.sin(2 * Math.PI * 60 * seconds) *
      accent(seconds % beatSeconds, Math.floor(seconds / beatSeconds))
    )
  })

const kickAttack = (seconds: number) => (seconds < 0.09 ? 0.75 * Math.exp(-18 * seconds) : 0)

describe('song energy kick drive candidate', () => {
  it('separates a recurring on-beat attack from continuous low end and offbeat accents', () => {
    const steady = makeLowFrequencySignal(() => 0.25)
    const onBeat = makeLowFrequencySignal((seconds) => 0.04 + kickAttack(seconds))
    const offBeat = makeLowFrequencySignal(
      (seconds) => 0.04 + kickAttack((seconds + 0.25) % beatSeconds)
    )
    expect(analyzeSongEnergyKickDrive(steady, beatTimes)?.score).toBeLessThan(1)
    expect(analyzeSongEnergyKickDrive(offBeat, beatTimes)?.score).toBeLessThan(1)
    expect(analyzeSongEnergyKickDrive(onBeat, beatTimes)?.score).toBeGreaterThan(80)
  })

  it('rewards sustained repetition and is stable when the whole signal is turned down', () => {
    const steadyKick = makeLowFrequencySignal((seconds) => 0.04 + kickAttack(seconds))
    const steadyScore = analyzeSongEnergyKickDrive(steadyKick, beatTimes)?.score ?? 0
    const sparseKick = makeLowFrequencySignal(
      (seconds, beat) => 0.04 + (beat % 4 === 0 ? kickAttack(seconds) : 0)
    )
    expect(analyzeSongEnergyKickDrive(sparseKick, beatTimes)?.score).toBeLessThan(steadyScore / 2)
    expect(
      analyzeSongEnergyKickDrive(
        Float32Array.from(steadyKick, (sample) => sample / 4),
        beatTimes
      )?.score
    ).toBeCloseTo(steadyScore, 2)
    expect(analyzeSongEnergyKickDrive(steadyKick, [])).toBeNull()
  })

  it('substitutes only the weighted low-frequency contribution in the candidate score', () => {
    expect(buildSongEnergyKickDriveCandidateScore(70, 50, 50)).toBe(70)
    expect(buildSongEnergyKickDriveCandidateScore(70, 100, 0)).toBe(67)
    expect(buildSongEnergyKickDriveCandidateScore(70, 0, 100)).toBe(73)
  })

  it('exposes offline onset evidence without changing v13 score or beat times', () => {
    const signal = makeLowFrequencySignal((seconds) =>
      seconds >= 0.18 && seconds < 0.4 ? 0.6 : 0.04 + kickAttack(seconds)
    )
    const prepared = prepareSongEnergyKickDrive(signal, beatTimes)
    const v13 = prepared?.score()
    const onsets = prepared?.score({ contrastReference: 'before-onset' })
    expect(v13).toEqual(analyzeSongEnergyKickDrive(signal, beatTimes))
    expect(onsets?.beats.map((beat) => beat.timeSeconds)).toEqual(
      v13?.beats.map((beat) => beat.timeSeconds)
    )
    expect(onsets?.score).toBeGreaterThan(v13?.score ?? 100)
  })

  it('aligns repeated attacks while preserving the baseline beat identities', () => {
    const signal = makeLowFrequencySignal((seconds) => 0.04 + kickAttack(seconds))
    const lateBeatTimes = beatTimes.map((seconds) => seconds + 0.064)
    const comparison = compareSongEnergyKickDrive(signal, lateBeatTimes)
    expect(comparison?.current).toEqual(analyzeSongEnergyKickDrive(signal, lateBeatTimes))
    expect(comparison?.estimatedOffsetsMs[0]).toBeLessThanOrEqual(-48)
    expect(comparison?.phase.score).toBeGreaterThan(comparison?.current.score ?? 100)
    expect(comparison?.phase.beats.map((beat) => beat.timeSeconds)).toEqual(
      comparison?.phaseHpss.beats.map((beat) => beat.timeSeconds)
    )
  })

  it('extracts a stronger percussive low-frequency share on brief attacks than on a tone', () => {
    const tone = makeLowFrequencySignal(() => 0.25).subarray(0, sampleRate * 2)
    const attack = makeLowFrequencySignal(kickAttack).subarray(0, sampleRate * 2)
    const hop = 128
    const toneWeight = buildKickPercussiveWeights(tone, hop)(62, 68)
    const attackWeight = buildKickPercussiveWeights(attack, hop)(62, 68)
    expect(attackWeight).toBeGreaterThan(toneWeight + 0.2)
  })
})
