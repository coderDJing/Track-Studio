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

  it('sorts by Camelot wheel order ascending and descending while keeping missing keys at the end', () => {
    expect(planTracklistQuickSort(rows, 'keyAsc')).toEqual(['d', 'b', 'c', 'a'])
    expect(
      planTracklistQuickSort([{ id: 'e', group: 'e', bpm: 126, key: '' }, ...rows], 'keyDesc')
    ).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('sorts by energy ascending, descending, and peak-time arc while preserving locked groups', () => {
    const energyRows = [
      { id: 't1', group: 'g1', energy: 0.7 },
      { id: 't2', group: 'g2', energy: 0.2 },
      { id: 't3', group: 'g3', energy: 0.9 },
      { id: 't4', group: 'g4', energy: 0.5 },
      { id: 't5', group: 'g5', energy: 0.35 },
      { id: 't6', group: 'g6', energy: null }
    ]
    expect(planTracklistQuickSort(energyRows, 'energyAsc')).toEqual([
      't2',
      't5',
      't4',
      't1',
      't3',
      't6'
    ])
    expect(planTracklistQuickSort(energyRows, 'energyDesc')).toEqual([
      't3',
      't1',
      't4',
      't5',
      't2',
      't6'
    ])
    expect(planTracklistQuickSort(energyRows, 'energyArc')).toEqual([
      't2',
      't5',
      't1',
      't3',
      't4',
      't6'
    ])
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
