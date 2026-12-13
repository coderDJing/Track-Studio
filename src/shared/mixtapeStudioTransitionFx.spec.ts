import { describe, expect, it } from 'vitest'
import {
  flipFxCurvePoints,
  hasCustomFxParameters,
  invertFxCurvePoints,
  planDuplicateFxBlock,
  resetFxRangeParameters,
  type StudioFxRange
} from './mixtapeStudioTransitionFx'

describe('mixtapeStudioTransitionFx block helpers', () => {
  it('detects and resets custom FX parameters while preserving timeline span and deck', () => {
    const clean: StudioFxRange = { start: 0.2, end: 0.5 }
    expect(hasCustomFxParameters(clean)).toBe(false)

    const customized: StudioFxRange = {
      start: 0.2,
      end: 0.5,
      scratchDeck: 'incoming',
      mix: 0.65,
      period: 4,
      bands: 2,
      delay: { beats: 0.5, feedback: 0.6 },
      curve: [
        { at: 0, amount: 0 },
        { at: 1, amount: 0.9 }
      ]
    }
    expect(hasCustomFxParameters(customized)).toBe(true)
    const reset = resetFxRangeParameters(customized)
    expect(reset).toEqual({ start: 0.2, end: 0.5, scratchDeck: 'incoming' })
    expect(hasCustomFxParameters(reset)).toBe(false)
  })

  it('plans non-overlapping duplicate blocks after or before the source span', () => {
    const after = planDuplicateFxBlock({ start: 0.2, end: 0.45, mix: 0.8 })
    expect(after).toEqual({ start: 0.45, end: 0.7, mix: 0.8 })

    const before = planDuplicateFxBlock({ start: 0.75, end: 1, mix: 0.5 })
    expect(before).toEqual({ start: 0.5, end: 0.75, mix: 0.5 })

    const full = planDuplicateFxBlock({ start: 0, end: 1 })
    expect(full).toBeNull()
  })

  it('mirrors FX curve points horizontally while inverting segment bends', () => {
    const flipped = flipFxCurvePoints([
      { at: 0, amount: 0, bend: 0.4 },
      { at: 0.25, amount: 0.8 },
      { at: 1, amount: 1 }
    ])
    expect(flipped).toEqual([
      { at: 0, amount: 1 },
      { at: 0.75, amount: 0.8, bend: -0.4 },
      { at: 1, amount: 0 }
    ])
  })

  it('inverts FX curve points vertically for both bipolar and unipolar effects', () => {
    const bipolar = invertFxCurvePoints(
      [
        { at: 0, amount: 0, bend: 0.3 },
        { at: 0.5, amount: -0.6 },
        { at: 1, amount: 0.8 }
      ],
      true
    )
    expect(bipolar).toEqual([
      { at: 0, amount: 0, bend: -0.3 },
      { at: 0.5, amount: 0.6 },
      { at: 1, amount: -0.8 }
    ])

    const unipolar = invertFxCurvePoints(
      [
        { at: 0, amount: 0.2, bend: -0.25 },
        { at: 1, amount: 1 }
      ],
      false
    )
    expect(unipolar).toEqual([
      { at: 0, amount: 0.8, bend: 0.25 },
      { at: 1, amount: 0 }
    ])
  })
})
