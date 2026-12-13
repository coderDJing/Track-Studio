import { describe, expect, it } from 'vitest'
import { estimateSelectionMusicalLength } from './studioRangeSelection'

describe('estimateSelectionMusicalLength', () => {
  it('reports exact bar counts for 1, 4, 8, and 16 bar selections', () => {
    expect(estimateSelectionMusicalLength(120, 2)).toEqual({ unit: 'bars', count: 1 })
    expect(estimateSelectionMusicalLength(120, 8)).toEqual({ unit: 'bars', count: 4 })
    expect(estimateSelectionMusicalLength(128, (16 * 4 * 60) / 128)).toEqual({
      unit: 'bars',
      count: 16
    })
  })

  it('reports integer or decimal beat counts for sub-bar or non-bar selections', () => {
    expect(estimateSelectionMusicalLength(120, 1)).toEqual({ unit: 'beats', count: 2 })
    expect(estimateSelectionMusicalLength(120, 1.3)).toEqual({ unit: 'beats', count: 2.6 })
  })

  it('returns null for missing BPM or tiny selections', () => {
    expect(estimateSelectionMusicalLength(0, 8)).toBeNull()
    expect(estimateSelectionMusicalLength(undefined, 8)).toBeNull()
    expect(estimateSelectionMusicalLength(120, 0.05)).toBeNull()
  })
})
