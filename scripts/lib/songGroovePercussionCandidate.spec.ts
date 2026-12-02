import { describe, expect, it } from 'vitest'
import { MEL_BAND_COUNT } from '../../src/main/workers/songEnergyMel'
import { buildGroovePercussionSpectra } from './songGroovePercussionCandidate'

describe('offline percussion spectra', () => {
  it('retains a broadband impulse and removes an isolated stationary tone from the HPSS output', () => {
    const frameCount = 65
    const frames = new Float32Array(frameCount * MEL_BAND_COUNT)
    for (let t = 0; t < frameCount; t++) frames[t * MEL_BAND_COUNT + 15] = 2
    const offset = 32 * MEL_BAND_COUNT
    frames.fill(3, offset, offset + MEL_BAND_COUNT)
    const { hpss } = buildGroovePercussionSpectra({ frames, frameCount })
    expect(hpss.frames[15]).toBe(0)
    expect(hpss.frames[offset + 48]).toBe(3)
    expect(hpss.frames[offset + 15]).toBeGreaterThan(0)
    expect(hpss.frames[offset + 15]).toBeLessThan(3)
  })

  it('adapts PCEN to a sustained level and handles silence at clip boundaries', () => {
    const frameCount = 8
    const frames = new Float32Array(frameCount * MEL_BAND_COUNT)
    for (let t = 1; t < frameCount; t++) frames[t * MEL_BAND_COUNT] = 1
    const { pcen, hpss } = buildGroovePercussionSpectra({ frames, frameCount })
    expect(pcen.frames[0]).toBe(0)
    expect(pcen.frames[MEL_BAND_COUNT]).toBeGreaterThan(pcen.frames[7 * MEL_BAND_COUNT])
    expect(pcen.frames[1]).toBe(0)
    expect(hpss.frames.every((x) => x === 0)).toBe(true)
    expect(frames[MEL_BAND_COUNT]).toBe(1)
  })
})
