import { describe, expect, it } from 'vitest'
import { normalizeSongBeatGridMap } from './songBeatGridMap'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridRuntimeV2,
  normalizeSongBeatGridDownbeatBeatOffset,
  normalizeSongBeatGridMapV2,
  projectSongBeatGridMapV2ToFixedGrid,
  resolveSongBeatGridRuntimeV2BeatJumpSec,
  resolveSongBeatGridV2BeatJumpSec,
  resolveSongBeatGridV2BpmAtSec,
  summarizeSongBeatGridV2Bpm,
  SONG_BEAT_GRID_MAP_V2_VERSION
} from './songBeatGridMapV2'

describe('SongBeatGridMap v2', () => {
  it('uses a single clip for fixed grids and preserves the analysis source', () => {
    const map = createSongBeatGridMapV2FromFixedGrid({
      bpm: 128,
      firstBeatMs: 125,
      downbeatBeatOffset: 2,
      source: 'analysis'
    })

    expect(map).toMatchObject({
      version: SONG_BEAT_GRID_MAP_V2_VERSION,
      source: 'analysis',
      clips: [{ startSec: 0, anchorSec: 0.125, bpm: 128, downbeatBeatOffset: 2 }]
    })
  })

  it('strictly accepts only the four valid downbeat offsets', () => {
    expect(normalizeSongBeatGridDownbeatBeatOffset(0)).toBe(0)
    expect(normalizeSongBeatGridDownbeatBeatOffset(3)).toBe(3)
    expect(normalizeSongBeatGridDownbeatBeatOffset(4)).toBeNull()
    expect(normalizeSongBeatGridDownbeatBeatOffset(-1)).toBeNull()
    expect(normalizeSongBeatGridDownbeatBeatOffset(1.5)).toBeNull()
  })

  it('does not accept a v1 bar offset as a v2 map', () => {
    expect(
      normalizeSongBeatGridMapV2({
        version: 1,
        source: 'manual',
        clips: [{ startSec: 0, anchorSec: 0, bpm: 128, barBeatOffset: 0 }]
      })
    ).toBeNull()
  })

  it('provides an equivalent read-only four-beat projection to remaining v1 consumers', () => {
    const map = createSongBeatGridMapV2FromFixedGrid({
      bpm: 128,
      firstBeatMs: 0,
      downbeatBeatOffset: 3,
      source: 'analysis'
    })

    expect(normalizeSongBeatGridMap(map, { allowSingleClip: true })).toMatchObject({
      version: 2,
      source: 'analysis',
      clips: [{ barBeatOffset: 3 }]
    })
  })

  it('generates only beat and downbeat lines while keeping dynamic boundaries independent', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 2, anchorSec: 2, bpm: 120, downbeatBeatOffset: 1 }
      ],
      'manual'
    )
    const runtime = createSongBeatGridRuntimeV2(map, 4)

    expect(runtime?.clipBoundaries).toEqual([2])
    expect(new Set(runtime?.lines.map((line) => line.level))).toEqual(new Set(['downbeat', 'beat']))
    expect(
      runtime?.lines.filter((line) => line.level === 'downbeat').map((line) => line.sec)
    ).toEqual([0, 2.5])
  })

  it('resolves BPM and beat jumps directly from the v2 runtime', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 2, anchorSec: 2, bpm: 150, downbeatBeatOffset: 0 }
      ],
      'analysis'
    )

    expect(resolveSongBeatGridV2BpmAtSec(map, 4, 1)).toBe(120)
    expect(resolveSongBeatGridV2BpmAtSec(map, 4, 3)).toBe(150)
    expect(resolveSongBeatGridV2BeatJumpSec(map, 4, 0.5, 2)).toBe(1.5)
  })

  it('reuses one runtime for jumps across tempo changes, fractional beats and track edges', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0.1, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 4, anchorSec: 4.1, bpm: 150, downbeatBeatOffset: 1 }
      ],
      'manual'
    )
    const runtime = createSongBeatGridRuntimeV2(map, 8)!
    const jumps = [
      [5.7, -8, 2.1],
      [5.9, -8, 2.35],
      [2.35, 8, 5.9],
      [0.05, 1, 0.55],
      [0.1, -4, 0],
      [7.9, 4, 8]
    ] as const
    for (const [sec, beats, expected] of jumps) {
      expect(resolveSongBeatGridRuntimeV2BeatJumpSec(runtime, sec, beats)).toBe(expected)
      expect(resolveSongBeatGridV2BeatJumpSec(map, 8, sec, beats)).toBe(expected)
    }
    expect(resolveSongBeatGridRuntimeV2BeatJumpSec(runtime, 3, Number.NaN)).toBeNull()
  })

  it('builds list display and sorting values from a v2 map', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 128, downbeatBeatOffset: 0 },
        { startSec: 16, anchorSec: 16, bpm: 130, downbeatBeatOffset: 0 }
      ],
      'analysis'
    )

    expect(summarizeSongBeatGridV2Bpm(map)).toMatchObject({
      displayText: '128 -> 130',
      values: [128, 130],
      minimumBpm: 128,
      isDynamic: true
    })
  })

  it('preserves downbeat phase modulo 4 when projecting shifted anchors to a fixed grid', () => {
    const map = createSongBeatGridMapV2FromClips(
      [{ startSec: 0, anchorSec: 42.569944, bpm: 178, downbeatBeatOffset: 1 }],
      'manual',
      { allowSingleClip: true }
    )
    const runtime = createSongBeatGridRuntimeV2(map, 60)
    const projection = projectSongBeatGridMapV2ToFixedGrid(map)
    const firstDownbeat = runtime?.lines.find((line) => line.level === 'downbeat')
    expect(projection).not.toBeNull()
    expect(firstDownbeat).not.toBeUndefined()
    if (!projection || !firstDownbeat) return

    const projectedFirstDownbeatSec =
      projection.firstBeatMs / 1000 + projection.downbeatBeatOffset * (60 / projection.bpm)
    expect(projectedFirstDownbeatSec).toBeCloseTo(firstDownbeat.sec, 3)
  })
})

it('lands beat jumps on inset first and last beats and retains a fractional beat near each edge', () => {
  const map = createSongBeatGridMapV2FromFixedGrid({
    bpm: 120,
    firstBeatMs: 200,
    downbeatBeatOffset: 0
  })
  expect(resolveSongBeatGridV2BeatJumpSec(map, 3, 1.2, -2)).toBeCloseTo(0.2)
  expect(resolveSongBeatGridV2BeatJumpSec(map, 3, 1.2, 3)).toBeCloseTo(2.7)
  expect(resolveSongBeatGridV2BeatJumpSec(map, 3, 1.1, -2)).toBeCloseTo(0.1)
  expect(resolveSongBeatGridV2BeatJumpSec(map, 3, 1.3, 3)).toBeCloseTo(2.8)
})
