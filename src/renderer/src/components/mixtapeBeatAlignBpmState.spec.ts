import { describe, expect, it } from 'vitest'
import {
  buildSavedBeatGridMap,
  computeOctaveScaledPreviewBpm,
  computeTappedPreviewBpm,
  formatBeatAlignClockSec
} from './mixtapeBeatAlignBpmState'

describe('mixtapeBeatAlignBpmState', () => {
  it('computes tapped BPM from valid tap intervals and ignores out-of-range gaps', () => {
    expect(computeTappedPreviewBpm([1000])).toBeNull()
    expect(computeTappedPreviewBpm([1000, 1500, 2000, 2500])).toBe(120)
    expect(computeTappedPreviewBpm([1000, 3500])).toBeNull()
  })

  it('scales BPM by half/double octaves within valid preview bounds', () => {
    expect(computeOctaveScaledPreviewBpm(140, 'half')).toBe(70)
    expect(computeOctaveScaledPreviewBpm(87.5, 'double')).toBe(175)
    expect(computeOctaveScaledPreviewBpm(180, 'double')).toBeNull()
    expect(computeOctaveScaledPreviewBpm(1.2, 'half')).toBeNull()
  })

  it('formats beat align clock timestamps and builds fallback fixed beatGridMap', () => {
    expect(formatBeatAlignClockSec(0)).toBe('00:00')
    expect(formatBeatAlignClockSec(84.7)).toBe('01:24')
    const saved = buildSavedBeatGridMap({
      previewBeatGridMap: null,
      previewBpm: 128,
      previewFirstBeatMs: 125,
      previewDownbeatBeatOffset: 5
    })
    expect(saved).toBeTruthy()
  })
})
