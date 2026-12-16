import { describe, expect, it } from 'vitest'
import {
  CUE_OVERLAP_QUICK_BPMS,
  listCueOverlapErrorRowIndices,
  nudgeCueOverlapBpm,
  resolveCueOverlapQuickBpmShortcut,
  stepCueOverlapErrorRowIndex,
  stepCueOverlapQuickBpm
} from './cueOverlapNavigation'

describe('cueOverlapNavigation', () => {
  it('nudges BPM in fine, normal, and coarse increments within [1.01, 999]', () => {
    expect(nudgeCueOverlapBpm(128, 128, 1, 'fine')).toBe(128.1)
    expect(nudgeCueOverlapBpm(128, 128, -1, 'normal')).toBe(127)
    expect(nudgeCueOverlapBpm(128, 128, 1, 'coarse')).toBe(133)
    expect(nudgeCueOverlapBpm(Number.NaN, 124, 1, 'normal')).toBe(125)
    expect(nudgeCueOverlapBpm(1.05, 128, -1, 'coarse')).toBe(1.01)
    expect(nudgeCueOverlapBpm(998, 128, 1, 'coarse')).toBe(999)
  })

  it('resolves quick BPM presets by digit shortcut and nearest-preset wheel stepping', () => {
    expect(CUE_OVERLAP_QUICK_BPMS).toEqual([120, 124, 128, 132, 140])
    expect(resolveCueOverlapQuickBpmShortcut('1')).toBe(120)
    expect(resolveCueOverlapQuickBpmShortcut('3')).toBe(128)
    expect(resolveCueOverlapQuickBpmShortcut('5')).toBe(140)
    expect(resolveCueOverlapQuickBpmShortcut('6')).toBeNull()
    expect(stepCueOverlapQuickBpm(126.2, 128, 1)).toBe(132)
    expect(stepCueOverlapQuickBpm(120, 128, -1)).toBe(120)
    expect(stepCueOverlapQuickBpm(140, 128, 1)).toBe(140)
  })

  it('lists and wraps across conflict rows in both directions', () => {
    const rows = [
      { error: null },
      { error: 'cueOrder' },
      { error: null },
      { error: 'grid' },
      { error: 'lockedConflict' }
    ]
    expect(listCueOverlapErrorRowIndices(rows)).toEqual([1, 3, 4])
    expect(stepCueOverlapErrorRowIndex(rows, -1, 1)).toBe(1)
    expect(stepCueOverlapErrorRowIndex(rows, 1, 1)).toBe(3)
    expect(stepCueOverlapErrorRowIndex(rows, 4, 1)).toBe(1)
    expect(stepCueOverlapErrorRowIndex(rows, 1, -1)).toBe(4)
    expect(stepCueOverlapErrorRowIndex(rows, 2, -1)).toBe(1)
    expect(stepCueOverlapErrorRowIndex([{ error: null }], -1, 1)).toBe(-1)
  })
})
