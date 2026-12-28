// Run with pnpm exec vitest run src/main/workers/songEnergyMel.spec.ts
import { describe, expect, it } from 'vitest'
import { buildSongEnergyMelFrames, extractSongEnergyFeatureSequence } from './songEnergyMel'

// Frozen v19 results using the full amplitude sort. Noise fills the peak list,
// two tones leave only a few peaks, then silence and impulses reuse the scratch space.
const examples = [
  {
    rate: 16000,
    rms: [0.2841222, 0.08174053],
    roughness: [0.93430924, 0.91142708, 0.46041048, 0.12847954, 0.13368082, 0.08022761, 0, 1, 1, 1]
  },
  {
    rate: 32000,
    rms: [0.2892324, 0.08833907],
    roughness: [
      0.62518907, 0.78531754, 0.52122617, 0.07540384, 0.07547162, 0.0485991, 0, 0.54180402,
      0.5386408, 0.53879988
    ]
  }
]

describe('energy spectrum extraction', () => {
  it.each(examples)('preserves v19 features at $rate Hz, including edge frames', (example) => {
    const { rate, rms, roughness } = example
    let state = 1927
    const samples = Float32Array.from({ length: Math.floor(rate * 0.3) + 1 }, (_, i) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      if (i < rate * 0.08) return state / 2 ** 32 - 0.5
      if (i < rate * 0.16) return 0.2 * Math.sin(i * 0.31) + 0.09 * Math.cos(i * 0.35)
      return i < rate * 0.22 ? 0 : Number(i % 131 === 0)
    })
    const features = extractSongEnergyFeatureSequence({
      normalizedSamples: samples,
      rawSamples: samples,
      sampleRate: rate
    })
    expect(features.frameCount).toBe(19)
    expect(features.frameRms[0]).toBeCloseTo(rms[0], 7)
    expect(features.frameRms[features.frameCount - 1]).toBeCloseTo(rms[1], 7)
    for (let i = 0; i < features.frameCount; i++) {
      expect(features.roughness[i]).toBeCloseTo(roughness[Math.floor(i / 2)], 6)
    }
    expect(features.melFrames).toStrictEqual(buildSongEnergyMelFrames(samples, rate).frames)
  })
})
