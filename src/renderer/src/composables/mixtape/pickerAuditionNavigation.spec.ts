import { describe, expect, it } from 'vitest'
import {
  collectAuditionLandmarks,
  resolveActiveAuditionSectionIndex,
  resolveMusicalAuditionStepSec,
  stepAuditionLandmark
} from './pickerAuditionNavigation'

describe('pickerAuditionNavigation', () => {
  it('collects, clamps, sorts, and deduplicates section and cue landmarks', () => {
    const landmarks = collectAuditionLandmarks({
      durationSec: 180,
      sections: [{ startSec: 0 }, { startSec: 32 }, { startSec: 96 }],
      hotCues: [{ sec: 32.02 }, { sec: 64 }],
      memoryCues: [{ sec: -2 }, { sec: 128 }, { sec: 220 }]
    })
    expect(landmarks).toEqual([0, 32, 64, 96, 128, 180])
  })

  it('returns empty landmarks when duration is zero or non-positive', () => {
    expect(
      collectAuditionLandmarks({
        durationSec: 0,
        sections: [{ startSec: 16 }]
      })
    ).toEqual([])
  })

  it('steps forward and backward with CDJ-style rewind grace', () => {
    const landmarks = [0, 16, 48, 80]
    expect(stepAuditionLandmark(landmarks, 0, 1)).toBe(16)
    expect(stepAuditionLandmark(landmarks, 16.01, 1)).toBe(48)
    expect(stepAuditionLandmark(landmarks, 80, 1)).toBeNull()

    // Past active landmark by more than rewindGraceSec -> rewinds to active landmark start
    expect(stepAuditionLandmark(landmarks, 51.2, -1)).toBe(48)
    // Within rewindGraceSec of landmark 48 -> steps to previous landmark 16
    expect(stepAuditionLandmark(landmarks, 48.2, -1)).toBe(16)
    // Near first landmark -> rewinds to 0 if slightly ahead, otherwise null at 0
    expect(stepAuditionLandmark(landmarks, 0.2, -1)).toBe(0)
    expect(stepAuditionLandmark(landmarks, 0, -1)).toBeNull()
  })

  it('resolves the active musical section index across section boundaries', () => {
    const sections = [
      { startSec: 0, endSec: 32 },
      { startSec: 32, endSec: 64 },
      { startSec: 64, endSec: 96 }
    ]
    expect(resolveActiveAuditionSectionIndex(sections, 0)).toBe(0)
    expect(resolveActiveAuditionSectionIndex(sections, 31.9)).toBe(0)
    expect(resolveActiveAuditionSectionIndex(sections, 32)).toBe(1)
    expect(resolveActiveAuditionSectionIndex(sections, 96)).toBe(2)
    expect(resolveActiveAuditionSectionIndex([], 12)).toBe(-1)
  })

  it('computes beat and bar musical seek step from BPM with clean fallback', () => {
    expect(resolveMusicalAuditionStepSec(120, true)).toBeCloseTo(0.5)
    expect(resolveMusicalAuditionStepSec(120, false)).toBeCloseTo(2)
    expect(resolveMusicalAuditionStepSec(undefined, true)).toBe(0.5)
    expect(resolveMusicalAuditionStepSec('', false)).toBe(2)
  })
})
