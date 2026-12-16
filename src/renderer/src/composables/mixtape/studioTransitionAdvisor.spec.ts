import { describe, expect, it } from 'vitest'
import {
  computeTransitionBpmGapRatio,
  recommendTransitionPrescriptions
} from './studioTransitionAdvisor'

describe('studioTransitionAdvisor', () => {
  it('prioritizes stemSwap when vocal clash exists and stems are ready', () => {
    const recs = recommendTransitionPrescriptions({
      bpms: [126, 126],
      compatible: true,
      energyTrend: 'steady',
      hasUnresolvedVocalClash: true,
      hasUnresolvedBassClash: false,
      stemsReady: true
    })
    expect(recs[0]).toEqual({
      preset: 'stemSwap',
      category: 'stems',
      bars: 8,
      reason: 'vocalClashStem'
    })
    expect(recs).toHaveLength(3)
  })

  it('recommends short echoOut and brakeStop transitions for >8% BPM jumps', () => {
    expect(computeTransitionBpmGapRatio([100, 128])).toBeCloseTo(0.28)
    const recs = recommendTransitionPrescriptions({
      bpms: [100, 128],
      compatible: true,
      energyTrend: 'steady',
      hasUnresolvedVocalClash: false,
      hasUnresolvedBassClash: false,
      stemsReady: false
    })
    expect(recs.map((r) => r.preset).slice(0, 2)).toEqual(['echoOut', 'brakeStop'])
    expect(recs[0].bars).toBe(4)
  })

  it('recommends energy-aware and smooth harmonic recipes when no clashes exist', () => {
    const liftRecs = recommendTransitionPrescriptions({
      bpms: [124, 126],
      compatible: true,
      energyTrend: 'lift',
      hasUnresolvedVocalClash: false,
      hasUnresolvedBassClash: false,
      stemsReady: false
    })
    expect(liftRecs[0]).toMatchObject({ preset: 'rollDrop', bars: 4, reason: 'energyLift' })
  })
})
