import { describe, expect, it } from 'vitest'
import { MixtapeStudioLimiter, STUDIO_LIMITER_CEILING_DB } from './mixtapeStudioLimiter'
import { normalizeStudioMaster, studioLoudnessGain } from './mixtapeStudioMaster'

describe('Studio master', () => {
  it('targets −7.5 LUFS within the trim range and leaves silence at unity', () => {
    expect(normalizeStudioMaster(null)).toEqual({ autoGain: true, limiter: true })
    expect(normalizeStudioMaster({ autoGain: false })).toEqual({ autoGain: false, limiter: true })
    expect(studioLoudnessGain(-7.5)).toBeCloseTo(1)
    expect(studioLoudnessGain(-17.5)).toBeCloseTo(10 ** 0.5)
    expect(studioLoudnessGain(-40)).toBeCloseTo(10 ** 0.6)
    expect(studioLoudnessGain(5)).toBeCloseTo(10 ** -0.6)
    expect(studioLoudnessGain(null)).toBe(1)
  })

  it('preserves a quiet signal and accounts for lookahead latency', () => {
    const limiter = new MixtapeStudioLimiter(48000)
    const audio = new Float32Array((limiter.latency + 128) * 2)
    audio[0] = 0.5
    audio[1] = -0.5
    limiter.processInterleaved(audio)
    expect(audio.subarray(0, limiter.latency * 2).every((sample) => sample === 0)).toBe(true)
    expect(audio[limiter.latency * 2]).toBe(0.5)
    expect(audio[limiter.latency * 2 + 1]).toBe(-0.5)
  })

  it('reduces an intersample peak even when both adjacent samples are below the ceiling', () => {
    const limiter = new MixtapeStudioLimiter(48000)
    const input = Float32Array.from({ length: (limiter.latency + 240) * 2 }, (_, i) =>
      i === 206 || i === 208 ? 0.95 : 0
    )
    limiter.processInterleaved(input)
    const a = input[(103 + limiter.latency) * 2]
    const b = input[(104 + limiter.latency) * 2]
    const cubicMidpoint = (a + b) * (9 / 16)
    expect(a).toBeLessThan(0.95)
    expect(cubicMidpoint).toBeLessThan(10 ** (STUDIO_LIMITER_CEILING_DB / 20))
  })
})
