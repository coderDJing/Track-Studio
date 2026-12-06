import { describe, expect, it } from 'vitest'
import { rankVocalPlacements } from './vocalPlacements'
const bars = Array.from({ length: 6 }, (_, i) => ({ start: i * 2, end: i * 2 + 2 }))
const profile = (...peaks: number[]) => ({ start: 0, end: 12, peaks })

describe('vocal placements', () => {
  it('compares the same audible phrase at distinct complete bars, favouring space in the incoming vocal', () => {
    const results = rankVocalPlacements(
      bars,
      bars,
      profile(0, 0.1, 0.8, 0.2, 0, 0),
      profile(0, 0.3, 0, 0.02, 0.5, 0.01),
      profile(0, 0.3, 0.5, 0.25, 0.3, 0.25)
    )
    expect(results.map((c) => c.start)).toEqual([10, 6, 2])
    expect(results.every((c) => c.source === bars[2])).toBe(true)
  })
  it('rejects silent stems and placements with incompatible durations', () => {
    const mute = profile(0, 0, 0, 0, 0, 0),
      active = profile(0.3, 0.3, 0.3, 0.3, 0.3, 0.3)
    expect(rankVocalPlacements(bars, bars, mute, mute, active)).toEqual([])
    expect(rankVocalPlacements(bars, bars, active, mute, mute)).toEqual([])
    expect(rankVocalPlacements(bars, [{ start: 8, end: 11 }], active, mute, active)).toEqual([])
  })
})
