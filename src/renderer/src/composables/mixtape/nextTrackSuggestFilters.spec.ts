import { describe, expect, it } from 'vitest'
import type { NextTrackSuggestion } from '@shared/mixtapeNextTrackSuggest'
import {
  filterNextTrackSuggestions,
  stepSuggestBpmLimit,
  stepSuggestEnergyDir
} from './nextTrackSuggestFilters'

const sampleItem = (overrides: Partial<NextTrackSuggestion>): NextTrackSuggestion => ({
  filePath: '/music/track.flac',
  title: 'Night Drive',
  artist: 'DJ Nova',
  bpm: 128,
  bpmDiff: 0,
  bpmPercent: 0,
  halfOrDouble: false,
  key: '8A',
  move: 'same',
  duration: '04:12',
  score: 92,
  energyScore: 0.6,
  ...overrides
})

describe('nextTrackSuggestFilters', () => {
  it('cycles BPM tolerance and energy direction forward and backward', () => {
    expect(stepSuggestBpmLimit(0, 1)).toBe(3)
    expect(stepSuggestBpmLimit(3, 1)).toBe(6)
    expect(stepSuggestBpmLimit(6, 1)).toBe(0)
    expect(stepSuggestBpmLimit(0, -1)).toBe(6)

    expect(stepSuggestEnergyDir('all', 1)).toBe('up')
    expect(stepSuggestEnergyDir('up', 1)).toBe('steady')
    expect(stepSuggestEnergyDir('down', 1)).toBe('all')
    expect(stepSuggestEnergyDir('all', -1)).toBe('down')
  })

  it('filters suggestions by harmonic relation, BPM tolerance, energy progression, and query', () => {
    const items: NextTrackSuggestion[] = [
      sampleItem({
        filePath: '/a',
        title: 'Peak Hour',
        move: 'boost',
        bpmPercent: 2.1,
        energyScore: 0.75
      }),
      sampleItem({
        filePath: '/b',
        title: 'Steady Groove',
        move: 'same',
        bpmPercent: 4.5,
        energyScore: 0.62
      }),
      sampleItem({
        filePath: '/c',
        title: 'Cool Down',
        move: 'distant',
        bpmPercent: -1.5,
        energyScore: 0.42
      })
    ]

    expect(
      filterNextTrackSuggestions({
        suggestions: items,
        onlyHarmonic: true,
        bpmLimit: 0,
        energyDir: 'all',
        query: ''
      }).map((i) => i.filePath)
    ).toEqual(['/a', '/b'])

    expect(
      filterNextTrackSuggestions({
        suggestions: items,
        onlyHarmonic: false,
        bpmLimit: 3,
        energyDir: 'up',
        refEnergy: 0.6,
        query: ''
      }).map((i) => i.filePath)
    ).toEqual(['/a'])

    expect(
      filterNextTrackSuggestions({
        suggestions: items,
        onlyHarmonic: false,
        bpmLimit: 0,
        energyDir: 'all',
        query: 'groove'
      }).map((i) => i.filePath)
    ).toEqual(['/b'])
  })
})
