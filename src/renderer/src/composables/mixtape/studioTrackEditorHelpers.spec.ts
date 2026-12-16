import { describe, expect, it } from 'vitest'
import { createSongBeatGridMapV2FromClips } from '@shared/songBeatGridMapV2'
import type { StudioSourceGrid } from '@shared/mixtapeStudioSourceGrid'
import {
  buildScaledFixedStudioGrid,
  computePhraseBarCount,
  hasStudioTrackToolEdit,
  hasUnresolvedTransitionRowClash,
  resolveActiveTrackCueKey,
  resolveStudioTrackGridStatus
} from './studioTrackEditorHelpers'
import type { MixtapeTrack } from './types'

describe('studioTrackEditorHelpers', () => {
  it('detects non-flat envelope and loop edits per track tool', () => {
    const clean = {
      id: 't1',
      gainEnvelope: [{ sec: 0, gain: 1 }],
      volumeEnvelope: [{ sec: 0, gain: 1 }]
    } as unknown as MixtapeTrack
    expect(hasStudioTrackToolEdit(clean, 'gain')).toBe(false)
    expect(hasStudioTrackToolEdit(clean, 'loop')).toBe(false)

    const edited = {
      id: 't2',
      loopSegments: [{ startSec: 0, endSec: 4, repeatCount: 2 }],
      lowEnvelope: [
        { sec: 0, gain: 1 },
        { sec: 8, gain: 0.2 }
      ]
    } as unknown as MixtapeTrack
    expect(hasStudioTrackToolEdit(edited, 'loop')).toBe(true)
    expect(hasStudioTrackToolEdit(edited, 'low')).toBe(true)
    expect(hasStudioTrackToolEdit(edited, 'high')).toBe(false)
  })

  it('computes musical bar count for a phrase span and resolves active cue key at playhead', () => {
    expect(computePhraseBarCount(0, 16, 120)).toBe(8)
    expect(computePhraseBarCount(10, 10, 128)).toBe(0)

    const cues = [
      { key: 'a', localSec: 0 },
      { key: 'b', localSec: 16 },
      { key: 'c', localSec: 32 }
    ]
    expect(
      resolveActiveTrackCueKey({
        trackStartSec: 100,
        trackDurationSec: 60,
        playheadSec: 118,
        cues
      })
    ).toBe('b')
    expect(
      resolveActiveTrackCueKey({
        trackStartSec: 100,
        trackDurationSec: 60,
        playheadSec: 90,
        cues
      })
    ).toBe('')
  })

  it('resolves studio track grid edit status and builds scaled fixed BPM grids', () => {
    const beatGridMap = createSongBeatGridMapV2FromClips(
      [
        {
          startSec: 0,
          bpm: 120,
          anchorSec: 0,
          downbeatBeatOffset: 0
        }
      ],
      'manual',
      { durationSec: 120, allowSingleClip: true }
    )
    expect(beatGridMap).toBeTruthy()
    if (!beatGridMap) return
    const baseGrid: StudioSourceGrid = { beatGridMap }
    const doubledGrid = buildScaledFixedStudioGrid({
      currentGrid: baseGrid,
      baseBpm: 120,
      factor: 2,
      durationSec: 120
    })
    expect(doubledGrid?.beatGridMap.clips[0]?.bpm).toBe(240)
    expect(
      buildScaledFixedStudioGrid({
        currentGrid: baseGrid,
        baseBpm: 200,
        factor: 2,
        durationSec: 120
      })
    ).toBeNull()

    const trackWithEditedGrid = {
      id: 't1',
      beatGridMap: doubledGrid?.beatGridMap
    } as unknown as MixtapeTrack
    const status = resolveStudioTrackGridStatus(trackWithEditedGrid, [
      { id: 't1', originalSourceGrid: baseGrid, studioGridPinned: true }
    ])
    expect(status?.pinned).toBe(true)
    expect(status?.edited).toBe(true)
    expect(
      hasUnresolvedTransitionRowClash(
        undefined,
        () => 60,
        () => 60
      )
    ).toBe(false)
  })
})
