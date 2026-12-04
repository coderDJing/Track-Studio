import { expect, it } from 'vitest'
import { backingKeyShift, matchPlaybackSpeed } from './mixtapeLibraryMatch'
it('filters the actual audition speed inclusively, including half and double time', () => {
  const limits = { pitch: 1, percent: 3 } as const
  expect(matchPlaybackSpeed(103, 100, 1, limits)).toBeCloseTo(1.03)
  expect(matchPlaybackSpeed(97, 100, -1, limits)).toBeCloseTo(0.97)
  expect(matchPlaybackSpeed(96.99, 100, 0, limits)).toBeNull()
  expect(matchPlaybackSpeed(120, 60, 0, limits)).toBe(1)
  expect(matchPlaybackSpeed(120, 240, 0, limits)).toBe(1)
  expect(matchPlaybackSpeed(120, 60, 0)).toBeNull()
  expect(matchPlaybackSpeed(120, 120, 2, limits)).toBeNull()
  expect(matchPlaybackSpeed(120, 120, backingKeyShift('8A', '8B')!, { pitch: 0, percent: 3 })).toBe(
    1
  )
  expect(matchPlaybackSpeed(120, 120, -1, { pitch: 0, percent: 3 })).toBeNull()
})
