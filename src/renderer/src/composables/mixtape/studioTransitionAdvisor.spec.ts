import { describe, expect, it } from 'vitest'
import {
  computeTransitionBpmGapRatio,
  diagnoseTransitionAdvisor,
  recommendTransitionPrescriptions
} from './studioTransitionAdvisor'

describe('studioTransitionAdvisor', () => {
  it('prioritizes stemSwap when vocal clash is unresolved and stems are ready', () => {
    const list = recommendTransitionPrescriptions({
      bpms: [128, 128],
      compatible: true,
      energyTrend: 'steady',
      hasUnresolvedVocalClash: true,
      hasUnresolvedBassClash: false,
      stemsReady: true
    })
    expect(list).toHaveLength(3)
    expect(list[0]).toEqual({
      preset: 'stemSwap',
      category: 'stems',
      bars: 8,
      reason: 'vocalClashStem'
    })
  })

  it('recommends short echoOut and brakeStop on large BPM gaps (>8%)', () => {
    expect(computeTransitionBpmGapRatio([100, 125])).toBeCloseTo(0.25)
    const list = recommendTransitionPrescriptions({
      bpms: [100, 125],
      compatible: true,
      energyTrend: 'steady',
      hasUnresolvedVocalClash: false,
      hasUnresolvedBassClash: false,
      stemsReady: false
    })
    expect(list[0]).toMatchObject({ preset: 'echoOut', bars: 4, reason: 'largeBpmGap' })
    expect(list[1]).toMatchObject({ preset: 'brakeStop', bars: 2, reason: 'largeBpmGap' })
  })

  it('suggests 16-bar smooth harmonic blends when tracks are compatible and clash-free', () => {
    const list = recommendTransitionPrescriptions({
      bpms: [126, 128],
      compatible: true,
      energyTrend: 'steady',
      hasUnresolvedVocalClash: false,
      hasUnresolvedBassClash: false,
      stemsReady: true
    })
    expect(list[0]).toEqual({
      preset: 'stemBlend',
      category: 'stems',
      bars: 16,
      reason: 'smoothHarmonic'
    })
  })

  it('exposes live diagnosis tone/BPM delta and clamps recommended bars to available track headroom', () => {
    const report = diagnoseTransitionAdvisor({
      bpms: [126, 128],
      compatible: true,
      energyTrend: 'steady',
      hasUnresolvedVocalClash: false,
      hasUnresolvedBassClash: false,
      stemsReady: true,
      maxAvailableBars: 4
    })
    expect(report.primaryReason).toBe('smoothHarmonic')
    expect(report.tone).toBe('match')
    expect(report.bpmGapPct).toBe(1.6)
    expect(report.prescriptions.every((rec) => rec.bars <= 4)).toBe(true)
  })
})
