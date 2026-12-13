import { describe, expect, it } from 'vitest'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridRuntimeV2
} from './songBeatGridMapV2'
import type { StudioSourceGrid } from './mixtapeStudioSourceGrid'
import {
  adjustStudioGridSingleBeat,
  inspectStudioBeatAtSourceSec,
  resolveSingleBeatDragBounds,
  setStudioGridDownbeatAtSourceSec,
  setStudioGridFixedBpm,
  shiftStudioGridFromBeat,
  shiftWholeStudioGrid
} from './studioInlineBeatGridEdit'

function makeFixedGrid(bpm = 120, firstBeatMs = 200, downbeatBeatOffset = 0): StudioSourceGrid {
  const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
    bpm,
    firstBeatMs,
    downbeatBeatOffset,
    source: 'analysis'
  })!
  return { beatGridMap, timeBasisOffsetMs: 15 }
}

describe('studioInlineBeatGridEdit', () => {
  it('shifts the entire grid uniformly while preserving timeBasisOffsetMs and BPM', () => {
    const base = makeFixedGrid(120, 200, 0)
    const shifted = shiftWholeStudioGrid(base, 0.04, 30)
    expect(shifted).not.toBeNull()
    expect(shifted!.timeBasisOffsetMs).toBe(15)

    const beforeLines = createSongBeatGridRuntimeV2(base.beatGridMap, 30)!.lines
    const afterLines = createSongBeatGridRuntimeV2(shifted!.beatGridMap, 30)!.lines
    expect(afterLines[0].sec).toBeCloseTo(beforeLines[0].sec + 0.04, 4)
    expect(afterLines[4].sec).toBeCloseTo(beforeLines[4].sec + 0.04, 4)
    expect(afterLines[0].bpm).toBe(120)
  })

  it('sets a non-downbeat line as downbeat across both single-clip and multi-clip grids', () => {
    const base = makeFixedGrid(120, 0, 0)
    // Beat 0 = 0.0 (downbeat), Beat 1 = 0.5, Beat 2 = 1.0, Beat 3 = 1.5
    const updated = setStudioGridDownbeatAtSourceSec(base, 1.0, 20)
    expect(updated).not.toBeNull()
    const runtime = createSongBeatGridRuntimeV2(updated!.beatGridMap, 20)!
    expect(runtime.lines.find((l) => Math.abs(l.sec - 1.0) < 0.001)?.level).toBe('downbeat')
    expect(runtime.lines.find((l) => Math.abs(l.sec - 0.0) < 0.001)?.level).toBe('beat')
    expect(runtime.lines.find((l) => Math.abs(l.sec - 3.0) < 0.001)?.level).toBe('downbeat')

    // Multi-clip dynamic grid
    const dynamicMap = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 4, anchorSec: 4, bpm: 125, downbeatBeatOffset: 0 }
      ],
      'analysis',
      { durationSec: 20, allowSingleClip: true }
    )!
    const dynamicUpdated = setStudioGridDownbeatAtSourceSec({ beatGridMap: dynamicMap }, 0.5, 20)!
    const dynRt = createSongBeatGridRuntimeV2(dynamicUpdated.beatGridMap, 20)!
    // Beat ordinal 1 (0.5s) is downbeat -> every beat with (beatOrdinal - 1) % 4 === 0 is downbeat across clips
    for (const line of dynRt.lines) {
      const expected = (line.beatOrdinal - 1) % 4 === 0 ? 'downbeat' : 'beat'
      expect(line.level).toBe(expected)
    }
  })

  it('adjusts a single beat up to 50% without moving adjacent beats or changing bar phase', () => {
    const base = makeFixedGrid(120, 0, 0)
    const beforeLines = createSongBeatGridRuntimeV2(base.beatGridMap, 20)!.lines
    // Beat 4 is at 2.0s (downbeat). Move it by +0.12s -> 2.12s.
    const edited = adjustStudioGridSingleBeat(base, 2.0, 0.12, 20)
    expect(edited).not.toBeNull()
    const afterLines = createSongBeatGridRuntimeV2(edited!.beatGridMap, 20)!.lines

    expect(afterLines.length).toBe(beforeLines.length)
    expect(afterLines[3].sec).toBeCloseTo(1.5, 4)
    expect(afterLines[4].sec).toBeCloseTo(2.12, 4)
    expect(afterLines[4].level).toBe('downbeat')
    expect(afterLines[5].sec).toBeCloseTo(2.5, 4)
    expect(afterLines[6].sec).toBeCloseTo(3.0, 4)
    expect(afterLines[8].sec).toBeCloseTo(4.0, 4)
    expect(afterLines[8].level).toBe('downbeat')
  })

  it('clamps single-beat drag within +-50% of neighboring beat intervals', () => {
    const base = makeFixedGrid(120, 0, 0) // 0.5s per beat
    const bounds = resolveSingleBeatDragBounds(base, 2.0, 20)
    expect(bounds).not.toBeNull()
    expect(bounds!.minDeltaSec).toBeCloseTo(-0.25, 3)
    expect(bounds!.maxDeltaSec).toBeCloseTo(0.25, 3)

    const clamped = adjustStudioGridSingleBeat(base, 2.0, 0.45, 20)!
    const lines = createSongBeatGridRuntimeV2(clamped.beatGridMap, 20)!.lines
    expect(lines[4].sec).toBeCloseTo(2.25, 4)
    expect(lines[5].sec).toBeCloseTo(2.5, 4)
  })

  it('shifts a beat and all following beats while keeping earlier beats anchored', () => {
    const base = makeFixedGrid(120, 0, 0)
    // Shift from beat 4 (2.0s) by +0.15s
    const shifted = shiftStudioGridFromBeat(base, 2.0, 0.15, 20)
    expect(shifted).not.toBeNull()
    const lines = createSongBeatGridRuntimeV2(shifted!.beatGridMap, 20)!.lines

    expect(lines[2].sec).toBeCloseTo(1.0, 4)
    expect(lines[3].sec).toBeCloseTo(1.5, 4)
    expect(lines[4].sec).toBeCloseTo(2.15, 4)
    expect(lines[4].level).toBe('downbeat')
    expect(lines[5].sec).toBeCloseTo(2.65, 4)
    expect(lines[8].sec).toBeCloseTo(4.15, 4)
    expect(lines[8].level).toBe('downbeat')
  })

  it('sets a fixed BPM anchored at the inspected beat and collapses dynamic clips', () => {
    const base = makeFixedGrid(120, 0, 0)
    const warped = adjustStudioGridSingleBeat(base, 2.0, 0.1, 20)!
    expect(warped.beatGridMap.clips.length).toBeGreaterThan(1)

    const fixed = setStudioGridFixedBpm(warped, 128, 2.1, 20)
    expect(fixed).not.toBeNull()
    expect(fixed!.beatGridMap.clips).toHaveLength(1)
    expect(fixed!.beatGridMap.clips[0].bpm).toBe(128)
    const rt = createSongBeatGridRuntimeV2(fixed!.beatGridMap, 20)!
    const anchored = rt.lines.find((l) => Math.abs(l.sec - 2.1) < 0.001)
    expect(anchored?.level).toBe('downbeat')
  })

  it('inspects beat metadata accurately', () => {
    const base = makeFixedGrid(120, 0, 0)
    const info = inspectStudioBeatAtSourceSec(base.beatGridMap, 2.5, 20)
    expect(info).not.toBeNull()
    expect(info!.barNumber).toBe(2)
    expect(info!.beatInBar).toBe(2)
    expect(info!.bpm).toBe(120)
    expect(info!.isDynamic).toBe(false)
  })
})
