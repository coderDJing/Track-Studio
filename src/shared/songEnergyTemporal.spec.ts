// Run: pnpm exec vitest run src/shared/songEnergyTemporal.spec.ts
import { describe, expect, it } from 'vitest'
import {
  createEnergyWindowStats,
  summarizeSongEnergyTemporalSegments,
  type SongEnergyTemporalSegment
} from './songEnergyTemporal'

describe('energy window statistics', () => {
  it('reuses a sorted copy across different bands without leaking or changing frames', () => {
    const stats = createEnergyWindowStats(1, 8)
    const data = Float32Array.of(99, 6, NaN, 1, Infinity, 4, -Infinity, 7, 88)
    const original = data.slice()
    expect(stats.percentile(data, 0.7)).toBe(6)
    expect(stats.topTailMean(data, 0.6)).toBe(6.5)
    expect(stats.topTailMean([42, 3, 5], 0)).toBe(4)
    expect(stats.percentile([999, Infinity], 0.75)).toBe(0)
    expect(stats.topTailMean([], 0.75)).toBe(0)
    expect(stats.percentile(data, 0)).toBe(0)
    expect(stats.topTailMean(data, 0)).toBe(18 / 5)
    expect(data).toStrictEqual(original)
  })
})

const summarize = (scores: number[], useV19 = true, durations: number[] = []) => {
  let startSeconds = 0
  const segments = scores.map((score, index): SongEnergyTemporalSegment => {
    const endSeconds = startSeconds + (durations[index] ?? 8)
    const segment = {
      startSeconds,
      endSeconds,
      modelScore: score,
      activityScore: score,
      rhythmicScore: score,
      lowFrequencyScore: score,
      directPsychoacoustic: true
    }
    startSeconds = endSeconds
    return segment
  })
  return summarizeSongEnergyTemporalSegments(segments, false, true, useV19)!
}

describe('v19 sustained drive', () => {
  it('keeps a steady plateau ahead of a breakdown and recovery with the same peak', () => {
    const steady = summarize(Array<number>(12).fill(70))
    const interrupted = summarize([70, 70, 70, 70, 20, 20, 20, 70, 70, 70, 70, 70])
    expect(steady.drivingScore).toBeGreaterThanOrEqual(75)
    expect(interrupted.sustainedScore).toBe(steady.sustainedScore)
    expect(interrupted.drivingScore).toBeLessThan(steady.drivingScore - 10)
    expect(interrupted.dropScore).toBeGreaterThan(steady.dropScore)
  })

  it('rewards longer unbroken runs at equal high-energy coverage and sustained level', () => {
    const longRun = summarize([70, 70, 70, 70, 20, 20, 20, 70, 70, 70, 70, 70])
    const shortRuns = summarize([70, 70, 70, 20, 70, 20, 70, 20, 70, 70, 70, 70])
    expect(longRun.sustainedScore).toBe(shortRuns.sustainedScore)
    expect(longRun.highEnergyCoverageScore).toBe(shortRuns.highEnergyCoverageScore)
    expect(longRun.drivingScore).toBeGreaterThan(shortRuns.drivingScore)
  })

  it('weights unequal segment lengths even when all segments are below the coverage threshold', () => {
    const longTail = summarize([10, 50, 50], true, [2, 8, 14])
    const shortTail = summarize([10, 50, 50], true, [14, 8, 2])
    expect(longTail.highEnergyCoverageScore).toBe(0)
    expect(shortTail.highEnergyCoverageScore).toBe(0)
    expect(longTail.drivingScore).toBeGreaterThan(shortTail.drivingScore)
    expect(summarize([0]).drivingScore).toBe(0)
  })
})

describe('v19 transition evidence', () => {
  it('counts a single step only once on both edges of a plateau, including the outro', () => {
    const scores = [20, 20, 20, 20, 80, 80, 80, 80, 20, 20, 20, 20]
    const current = summarize(scores)
    expect(current).toMatchObject({ dropCount: 1, breakdownCount: 1 })
    expect(current.energyCurve.filter((point) => point.role === 'drop')).toEqual([
      current.energyCurve[4]
    ])
    expect(current.energyCurve.filter((point) => point.role === 'breakdown')).toEqual([
      current.energyCurve[8]
    ])
    expect(summarize(scores, false)).toMatchObject({
      dropCount: 2,
      breakdownCount: 2,
      drivingScore: 100
    })
  })

  it('uses the strongest evidence in a run and preserves the full two-step transition', () => {
    const result = summarize([50, 50, 50, 58, 70, 70, 70, 58, 50, 50, 50])
    expect(result).toMatchObject({
      dropCount: 1,
      breakdownCount: 1,
      dropScore: 84,
      breakdownScore: 84
    })
    expect(result.energyCurve[4].role).toBe('drop')
    expect(result.energyCurve[8].role).toBe('breakdown')
  })

  it('retains a two-step transition below the individual step thresholds', () => {
    const result = summarize([50, 50, 50, 57, 63, 63, 63, 57, 50, 50, 50])
    expect(result).toMatchObject({ dropCount: 1, breakdownCount: 1 })
    expect(result.energyCurve[4].role).toBe('drop')
    expect(result.energyCurve[8].role).toBe('breakdown')
  })

  it('detects a strong transition to a sustained high section below the relative threshold', () => {
    const scores = [79, 78, 78, 31, 33, 70, 71, 68]
    expect(summarize(scores, false).dropCount).toBe(0)
    expect(summarize(scores)).toMatchObject({ dropCount: 1, breakdownCount: 1 })
    expect(summarize([...scores].reverse())).toMatchObject({ dropCount: 1, breakdownCount: 1 })
  })

  it('keeps the relative threshold for isolated peaks and weak or quiet changes', () => {
    const isolated = [80, 80, 80, 80, 38, 70, 32, 32, 32, 32]
    const weak = [80, 80, 80, 80, 56, 70, 71, 68]
    const quiet = [5, 5, 5, 5, 25, 25, 25, 25]
    for (const scores of [isolated, weak, quiet]) {
      expect(summarize(scores).dropCount).toBe(0)
      expect(summarize([...scores].reverse()).breakdownCount).toBe(0)
    }
  })

  it('keeps closely spaced events when their direction alternates', () => {
    const result = summarize([20, 20, 80, 20, 80, 20, 20])
    expect(result).toMatchObject({ dropCount: 2, breakdownCount: 2 })
    expect(result.energyCurve.slice(2, 6).map((point) => point.role)).toEqual([
      'drop',
      'breakdown',
      'drop',
      'breakdown'
    ])
  })
})
