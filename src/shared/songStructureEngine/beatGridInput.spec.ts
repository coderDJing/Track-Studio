import { describe, expect, it } from 'vitest'
import { createSongBeatGridMapV2FromClips } from '../songBeatGridMapV2'
import { prepareStructureGrid, type TimedBeat } from './beatGridInput'

describe('structure analysis grid', () => {
  it('keeps measured beat times while correcting the initial analysis phase', () => {
    const beats: TimedBeat[] = Array.from({ length: 8 }, (_, index) => ({
      timeMicros: 750123 + index * 600000,
      position: 1,
      bpm: 100
    }))
    const grid = prepareStructureGrid({ kind: 'beats', beats, trackBpm: 120 }, 5)
    expect(grid?.firstBeatMicros).toBe(250000)
    expect(grid?.firstDownbeatPosition).toBe(4)
    expect(grid?.beatSeconds[0]).toBe(0.750123)
  })

  it('weights tempo in audio coordinates and keeps the playback offset separate', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0.125, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 10.125, anchorSec: 10.125, bpm: 90, downbeatBeatOffset: 0 }
      ],
      'analysis'
    )!
    const grid = prepareStructureGrid({ kind: 'timeline', map, timeBasisOffsetMs: 125 }, 40)
    expect(grid?.tempoHundredths).toBe(9750)
    expect(grid?.firstBeatMicros).toBe(0)
    expect(grid?.beatSeconds[21]).toBeCloseTo(10 + 2 / 3, 6)
    expect(grid?.playbackOffsetSec).toBe(0.125)
  })

  it('distinguishes a confirmed empty beat list from a missing variable tempo', () => {
    expect(prepareStructureGrid({ kind: 'beats', beats: [] }, 0)).toBeNull()
    expect(() =>
      prepareStructureGrid(
        {
          kind: 'beats',
          beats: [
            { timeMicros: 0, bpm: 120, position: 1 },
            { timeMicros: 500000, bpm: 100, position: 2 }
          ]
        },
        4
      )
    ).toThrow('track tempo')
  })
})
