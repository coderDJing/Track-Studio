import { describe, expect, it } from 'vitest'
import { resolveLockedPointSec } from './mixtapeGlobalBpmEditorShared'

describe('master tempo point position after a BPM edit', () => {
  it('preserves the preceding ramp’s fractional beat count', () => {
    const points = [0, 0.34, 0.8, 4].map((sec) => ({ sec, bpm: 120 }))
    const sec = resolveLockedPointSec(points, 2, 130)
    expect(((sec - 0.34) * 250) / 120).toBeCloseTo(0.92, 3)
  })

  it('keeps both sides of a vertical change together', () => {
    const points = [0, 4, 4, 10].map((sec, i) => ({ sec, bpm: 100 + i * 10 }))
    expect(resolveLockedPointSec(points, 1, 115)).toBe(4)
    expect(resolveLockedPointSec(points, 2, 127)).toBe(4)
  })

  it('stops before a close neighbour when a ramp slows down', () => {
    const points = [0, 10, 10.1, 20].map((sec) => ({ sec, bpm: 120 }))
    expect(resolveLockedPointSec(points, 1, 110)).toBeLessThan(10.1 - 0.0001)
  })
})
