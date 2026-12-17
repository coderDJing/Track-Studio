import { describe, expect, it } from 'vitest'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { MixtapeTrack } from './types'
import { planCloseArrangementGaps } from './studioCloseGaps'

function makeItem(id: string, mixOrder: number, startSec: number, durationSec: number) {
  return {
    track: {
      id,
      mixOrder,
      title: id,
      filePath: `/audio/${id}.mp3`,
      duration: '03:00'
    } as MixtapeTrack,
    startSec,
    endSec: startSec + durationSec
  }
}

describe('studioCloseGaps', () => {
  it('returns null when all tracks already overlap or touch cleanly', () => {
    const plan = planCloseArrangementGaps([
      makeItem('t1', 1, 0, 180),
      makeItem('t2', 2, 164, 180),
      makeItem('t3', 3, 328, 180)
    ])
    expect(plan).toBeNull()
  })

  it('closes silent gaps while preserving downstream transition overlaps intact', () => {
    const plan = planCloseArrangementGaps([
      makeItem('t1', 1, 0, 180),
      makeItem('t2', 2, 190, 180), // 10s gap after t1
      makeItem('t3', 3, 354, 180), // 16s overlap with t2 (370 - 354 = 16)
      makeItem('t4', 4, 540, 180) // 6s gap after t3 (540 - 534 = 6)
    ])
    expect(plan).not.toBeNull()
    expect(plan?.gapCount).toBe(2)
    expect(plan?.totalClosedSec).toBe(16)
    expect(plan?.entries).toEqual([
      { trackId: 't2', beforeStartSec: 190, afterStartSec: 180 },
      { trackId: 't3', beforeStartSec: 354, afterStartSec: 344 },
      { trackId: 't4', beforeStartSec: 540, afterStartSec: 524 }
    ])
  })

  it('preserves voiceover/sample bridges across track handoffs and shifts downstream samples in lockstep', () => {
    const voiceBridge: MixtapeSampleClip = {
      id: 'vo-bridge',
      trackId: '',
      externalSource: { filePath: '/voice/bridge.wav', durationSec: 14 },
      kind: 'full',
      sourceStartSec: 0,
      sourceEndSec: 14,
      startSec: 176, // 176..190 bridges t1 (0..180) -> t2 (188..368) completely!
      laneIndex: 10,
      duckDb: 9,
      gainDb: 0
    }
    const downstreamRiser: MixtapeSampleClip = {
      id: 'riser-late',
      trackId: '',
      externalSource: { filePath: '/fx/riser.wav', durationSec: 4 },
      kind: 'full',
      sourceStartSec: 0,
      sourceEndSec: 4,
      startSec: 400, // sits on t3 (380..560), after the 12s silence gap (368..380)
      laneIndex: 0,
      gainDb: 0
    }

    const plan = planCloseArrangementGaps(
      [
        makeItem('t1', 1, 0, 180),
        makeItem('t2', 2, 188, 180), // bridged by voiceover 176..190 -> NOT closed!
        makeItem('t3', 3, 380, 180) // 12s uncovered silence gap (368..380) -> closed by 12s!
      ],
      {
        sampleSpans: [
          { startSec: 176, endSec: 190 },
          { startSec: 400, endSec: 404 }
        ],
        rawClips: [voiceBridge, downstreamRiser]
      }
    )

    expect(plan).not.toBeNull()
    expect(plan?.gapCount).toBe(1)
    expect(plan?.totalClosedSec).toBe(12)
    expect(plan?.entries).toEqual([{ trackId: 't3', beforeStartSec: 380, afterStartSec: 368 }])
    expect(plan?.sampleChanges).toEqual([
      {
        id: 'riser-late',
        before: downstreamRiser,
        after: { ...downstreamRiser, startSec: 388 }
      }
    ])
  })
})
