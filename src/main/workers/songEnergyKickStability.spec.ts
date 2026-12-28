// Run with pnpm exec vitest run src/main/workers/songEnergyKickStability.spec.ts
import { describe, expect, it } from 'vitest'
import { analyzeSongEnergyWithModel, SONG_ENERGY_ANALYSIS_SAMPLE_RATE } from './songEnergyModel'

const rate = SONG_ENERGY_ANALYSIS_SAMPLE_RATE

// Only the amplitude of the short pulse changes. A stronger low-frequency
// component in the middle of the same beat masks it in the strict contrast test.
async function maskedKick(bpm: number, offset: number, amplitude: number) {
  const period = 60 / bpm
  const pcmData = new Float32Array(Math.ceil(40 * period * rate))
  for (let i = 0; i < pcmData.length; i++) {
    const sec = i / rate
    const beat = Math.floor(sec / period)
    const time = sec - beat * period
    const active = beat % 2 === 1
    const pulse = active && time >= offset && time < offset + 0.08
    const mask = active && time / period > 0.38 && time / period < 0.82
    const level = (pulse ? amplitude : 0) + (mask ? 0.6 : 0) + 0.012
    pcmData[i] =
      level * Math.sin(2 * Math.PI * 64 * sec) +
      0.03 * Math.sin(2 * Math.PI * 3100 * sec) * Math.exp(-90 * (time % (period / 2)))
  }
  let kick = NaN
  const result = await analyzeSongEnergyWithModel({
    pcmData,
    sampleRate: rate,
    channels: 1,
    bpm,
    firstBeatMs: 0,
    onKickDriveEvidence: (drive) => {
      kick = drive.score
    }
  })
  expect(result).not.toBeNull()
  return { kick, result }
}

describe('masked kick evidence', () => {
  it('preserves the complete v19 analysis of a delayed pulse under a stronger bass layer', async () => {
    const { result } = await maskedKick(135, 0.016, 0.3)
    expect(result).toEqual({
      energyScore: 51,
      energyAlgorithmVersion: 19,
      analysis: {
        version: 19,
        model: 'psychoacoustic-beatgrid-v19',
        sustainedScore: 51,
        averageScore: 50,
        medianScore: 50,
        peakScore: 53,
        rangeScore: 5,
        confidence: 52,
        patchCount: 10,
        danceabilityScore: 80,
        dancefloorScore: 60,
        dropScore: 0,
        breakdownScore: 0,
        rhythmicScore: 52,
        grooveAlgorithmVersion: 4,
        grooveScore: 77,
        mainSectionScore: 51,
        highEnergyCoverageScore: 0,
        dropCount: 0,
        breakdownCount: 0,
        drivingScore: 43,
        energyCurve: [
          { timeMs: 3556, score: 49, role: 'high' },
          { timeMs: 10667, score: 50, role: 'high' },
          { timeMs: 16000, score: 49, role: 'high' }
        ]
      }
    })
  })

  it.each([90, 112, 124, 135, 150, 175])(
    'keeps a recurring attack audible to the scorer as its amplitude increases at %i BPM',
    async (bpm) => {
      for (const offset of [0, 0.016]) {
        const { kick: weak } = await maskedKick(bpm, offset, 0.15)
        const { kick: medium } = await maskedKick(bpm, offset, 0.3)
        const { kick: strong } = await maskedKick(bpm, offset, 0.6)
        expect(weak).toBeGreaterThan(10)
        expect(medium).toBeGreaterThan(weak)
        expect(strong).toBeGreaterThanOrEqual(medium)
      }
    }
  )
})
