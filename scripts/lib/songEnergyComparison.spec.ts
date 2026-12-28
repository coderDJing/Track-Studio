// pnpm exec vitest run scripts/lib/songEnergyComparison.spec.ts
import { describe, expect, it } from 'vitest'
import { buildDriveComparison, compareSongEnergy } from './songEnergyComparison'

const rate = 32000

describe('paired energy benchmarks', () => {
  it('attenuates only the middle two phrases, preserving the source and grid', () => {
    const pcm = new Float32Array(rate * 72).fill(1)
    const { excerpt, attenuated, grid } = buildDriveComparison(pcm, {
      bpm: 120,
      firstBeatMs: 25,
      excerptStartPhrase: 1
    })
    expect(grid).toEqual({ bpm: 120, firstBeatMs: 25 })
    expect(excerpt.length).toBe(rate * 64)
    expect(attenuated.length).toBe(excerpt.length)
    const start = rate * 24 + 800
    const end = rate * 40 + 800
    expect(attenuated[start]).toBe(1)
    expect(attenuated[start + 1920]).toBeCloseTo((1 + 10 ** -0.3) / 2)
    expect(attenuated[rate * 32]).toBeCloseTo(10 ** -0.3)
    expect(attenuated[end]).toBe(1)
    expect(excerpt[rate * 32]).toBe(1)
    expect(pcm[rate * 40]).toBe(1)
  })

  it('runs both versions against the same PCM and rejects unscored inputs', async () => {
    const grid = { bpm: 120, firstBeatMs: 0 }
    const pcm = Float32Array.from({ length: rate * 10 }, (_, i) =>
      i % (rate / 2) < rate / 10 ? 0.25 * Math.sin((2 * Math.PI * 60 * i) / rate) : 0
    )
    const original = pcm.slice()
    const { v18, v19 } = await compareSongEnergy(pcm, grid)
    expect(v18.version).toBe(18)
    expect(v19.version).toBe(19)
    expect(v18.energy).toBeGreaterThan(0)
    expect(v19.energy).toBeGreaterThan(0)
    expect(pcm.every((value, i) => value === original[i])).toBe(true)
    await expect(compareSongEnergy(new Float32Array(rate), grid)).rejects.toThrow('v18')
  })
})
