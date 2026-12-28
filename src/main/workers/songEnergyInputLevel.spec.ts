// Run with pnpm exec vitest run src/main/workers/songEnergyInputLevel.spec.ts
import { describe, expect, it } from 'vitest'
import { normalizeEnergyInputLevel } from './songEnergyModel'

// Independent reference: visit every 400 ms block from its first sample.
// Prefix subtraction and sums of pre-rounded sub-blocks can change the gate.
function reference(input: Float32Array, rate: number) {
  const hop = Math.round(0.1 * rate)
  const width = Math.round(0.4 * rate)
  const powers: number[] = []
  let peak = 0
  for (const x of input) peak = Math.max(peak, Math.abs(x || 0))
  for (let start = 0; start + width <= input.length; start += hop) {
    let power = 0
    for (let i = start; i < start + width; i++) power += (input[i] || 0) ** 2
    const rms = Math.sqrt(power / width)
    if (rms > 1e-5) powers.push(rms * rms)
  }
  if (!powers.length) return { loudnessDb: -100, truePeakDb: -100, samples: input }
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
  const gate = mean(powers) * 0.1
  const loudnessDb = 20 * Math.log10(Math.sqrt(mean(powers.filter((power) => power >= gate))))
  const gain = Math.min(0.98 / peak, Math.max(0.22, Math.min(2.5, 10 ** ((-18 - loudnessDb) / 20))))
  return {
    loudnessDb,
    truePeakDb: 20 * Math.log10(peak),
    samples: Math.abs(gain - 1) < 0.01 ? input : input.map((x) => x * gain)
  }
}

describe('energy input gain parity', () => {
  it.each([16000, 32000, 11025])('keeps exact window powers and tail peaks at %i Hz', (rate) => {
    const width = Math.round(0.4 * rate)
    const hop = Math.round(0.1 * rate)
    const data = Float32Array.from({ length: 2 * rate + 3 }, (_, i) => {
      const level = i < width ? 0.27 : i < rate ? 0.00001 : 0.053
      return level * Math.sin(i * 0.092)
    })
    data[hop + 1] = NaN
    data[data.length - 1] = 1.7
    const original = data.slice()
    for (const length of [
      0,
      width - 1,
      width,
      width + hop - 1,
      width + hop,
      rate * 2,
      data.length
    ]) {
      const input = data.subarray(0, length)
      const expected = reference(input, rate)
      const actual = normalizeEnergyInputLevel(input, [0.22, 2.5], rate)
      expect(actual.loudnessDb).toBe(expected.loudnessDb)
      expect(actual.truePeakDb).toBe(expected.truePeakDb)
      expect(actual.samples.length).toBe(expected.samples.length)
      expect(actual.samples.findIndex((x, i) => !Object.is(x, expected.samples[i]))).toBe(-1)
    }
    expect(data.findIndex((x, i) => !Object.is(x, original[i]))).toBe(-1)
  })

  it('keeps the original samples for silence and levels inside the gain deadband', () => {
    for (const level of [0, 1e-6, 10 ** (-18 / 20)]) {
      const pcm = new Float32Array(32000).fill(level)
      const actual = normalizeEnergyInputLevel(pcm, [0.22, 2.5], 32000)
      expect(actual.samples).toBe(pcm)
      expect(actual.loudnessDb).toBe(reference(pcm, 32000).loudnessDb)
    }
  })
})
