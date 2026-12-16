import { describe, expect, it } from 'vitest'
import {
  FX_BAND_ALL_MASK,
  normalizeFxBandMask,
  stepFxBandMask,
  toggleFxBandBit,
  toStoredFxBandMask
} from './fxBandCycle'

describe('fxBandCycle', () => {
  it('normalizes full or zero masks cleanly', () => {
    expect(normalizeFxBandMask(undefined)).toBe(FX_BAND_ALL_MASK)
    expect(normalizeFxBandMask(0)).toBe(FX_BAND_ALL_MASK)
    expect(normalizeFxBandMask(6)).toBe(6)
    expect(toStoredFxBandMask(7)).toBeUndefined()
    expect(toStoredFxBandMask(6)).toBe(6)
  })

  it('toggles individual band bits and solos with shift', () => {
    // Full (7) toggling Low (1) -> Mid+High (6)
    expect(toggleFxBandBit(7, 1, false)).toBe(6)
    // Toggling last active bit (4 ^ 4 = 0) restores full (undefined)
    expect(toggleFxBandBit(4, 4, false)).toBeUndefined()
    // Soloing Mid (2)
    expect(toggleFxBandBit(7, 2, true)).toBe(2)
  })

  it('cycles DJ band voicings forward and backward with wraparound', () => {
    // 7 -> 6 (Mid+High) -> 4 (High) -> 2 (Mid) -> 1 (Low) -> 3 (Low+Mid) -> undefined (7)
    expect(stepFxBandMask(7, 1)).toBe(6)
    expect(stepFxBandMask(6, 1)).toBe(4)
    expect(stepFxBandMask(3, 1)).toBeUndefined()
    expect(stepFxBandMask(7, -1)).toBe(3)
    // Non-cycle mask (5 = Low+High) jumps deterministically into cycle
    expect(stepFxBandMask(5, 1)).toBe(6)
  })
})
