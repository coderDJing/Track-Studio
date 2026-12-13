import { describe, expect, it } from 'vitest'
import { summarizeOrderComparison } from './orderComparisonStats'

describe('orderComparisonStats', () => {
  it('computes before vs after harmonic matches, conflicts, and average BPM delta', () => {
    const before = [
      { key: '8A', bpm: 120 },
      { key: '3B', bpm: 132 },
      { key: '9A', bpm: 122 }
    ]
    const after = [
      { key: '8A', bpm: 120 },
      { key: '9A', bpm: 122 },
      { key: '10A', bpm: 124 }
    ]
    const summary = summarizeOrderComparison(before, after, 'fuzzy')
    expect(summary.before).toEqual({
      pairCount: 2,
      harmonicMatches: 0,
      keyConflicts: 2,
      avgBpmDelta: 11
    })
    expect(summary.after).toEqual({
      pairCount: 2,
      harmonicMatches: 2,
      keyConflicts: 0,
      avgBpmDelta: 2
    })
  })

  it('handles single-track or missing BPM/key gracefully', () => {
    const summary = summarizeOrderComparison(
      [{ key: '8A', bpm: 124 }],
      [{ key: '8A', bpm: 124 }],
      'mood'
    )
    expect(summary.before).toEqual({
      pairCount: 0,
      harmonicMatches: 0,
      keyConflicts: 0,
      avgBpmDelta: null
    })
    expect(summary.after.avgBpmDelta).toBeNull()
  })
})
