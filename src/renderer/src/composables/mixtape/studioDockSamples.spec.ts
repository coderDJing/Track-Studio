import { describe, expect, it } from 'vitest'
import {
  buildStudioDockSampleRows,
  filterStudioDockSamples,
  stepSampleDuckDb
} from './studioDockSamples'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { MixtapeTrack } from './types'

describe('studioDockSamples', () => {
  it('steps ducking dB across predefined ducking stops and clamps at ends', () => {
    expect(stepSampleDuckDb(0, -1)).toBeNull()
    expect(stepSampleDuckDb(0, 1)).toBe(3)
    expect(stepSampleDuckDb(12, 1)).toBe(15)
    expect(stepSampleDuckDb(36, 1)).toBeNull()
  })

  it('builds sorted sample rows with FX counts and filters by name or source kind', () => {
    const clips: MixtapeSampleClip[] = [
      {
        id: 'c2',
        trackId: '',
        kind: 'full',
        externalSource: { filePath: 'D:/fx/riser.wav', durationSec: 4 },
        sourceStartSec: 0,
        sourceEndSec: 4,
        startSec: 12,
        laneIndex: 1,
        gainDb: -2,
        studioFxBlocks: [{ id: 'b1', effect: 'echo', range: { start: 0, end: 2 } }]
      },
      {
        id: 'c1',
        trackId: 't1',
        kind: 'vocal',
        sourceStartSec: 2,
        sourceEndSec: 6,
        startSec: 4,
        laneIndex: 0,
        gainDb: 0
      }
    ]
    const tracks = [{ id: 't1', title: 'Opening Hook' }] as unknown as MixtapeTrack[]
    const rows = buildStudioDockSampleRows({
      clips,
      tracks,
      displayLanes: new Map([
        ['c1', 0],
        ['c2', 1]
      ]),
      resolveTrackDurationSeconds: () => 180
    })
    expect(rows.map((r) => ({ id: r.id, name: r.name, fxCount: r.fxCount }))).toEqual([
      { id: 'c1', name: 'Opening Hook', fxCount: 0 },
      { id: 'c2', name: 'riser.wav', fxCount: 1 }
    ])
    expect(filterStudioDockSamples(rows, 'riser', (k) => k).map((r) => r.id)).toEqual(['c2'])
    expect(filterStudioDockSamples(rows, 'VOCAL', (k) => k).map((r) => r.id)).toEqual(['c1'])
  })
})
