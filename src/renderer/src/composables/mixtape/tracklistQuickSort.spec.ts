import { describe, expect, it } from 'vitest'
import { planTracklistQuickSort } from './tracklistQuickSort'

describe('planTracklistQuickSort', () => {
  const rows = [
    { id: 'a', group: 'a', bpm: 128, key: '8A' },
    { id: 'b', group: 'b', bpm: 120, key: '1B' },
    { id: 'c', group: 'b', bpm: 132, key: '2B' },
    { id: 'd', group: 'd', bpm: 124, key: '1A' }
  ]

  it('sorts by BPM ascending and descending while keeping locked groups intact', () => {
    expect(planTracklistQuickSort(rows, 'bpmAsc')).toEqual(['b', 'c', 'd', 'a'])
    expect(planTracklistQuickSort(rows, 'bpmDesc')).toEqual(['a', 'd', 'b', 'c'])
  })

  it('sorts by Camelot wheel order while keeping locked groups intact', () => {
    expect(planTracklistQuickSort(rows, 'keyAsc')).toEqual(['d', 'b', 'c', 'a'])
  })

  it('reverses group order without inverting tracks inside a locked group', () => {
    expect(planTracklistQuickSort(rows, 'reverse')).toEqual(['d', 'b', 'c', 'a'])
  })

  it('returns null when order is already sorted or fewer than two groups exist', () => {
    expect(
      planTracklistQuickSort(
        [
          { id: 'x', group: 'x', bpm: 120, key: '1A' },
          { id: 'y', group: 'y', bpm: 125, key: '2A' }
        ],
        'bpmAsc'
      )
    ).toBeNull()
    expect(
      planTracklistQuickSort(
        [
          { id: 'x', group: 'g', bpm: 125, key: '2A' },
          { id: 'y', group: 'g', bpm: 120, key: '1A' }
        ],
        'bpmAsc'
      )
    ).toBeNull()
  })
})
