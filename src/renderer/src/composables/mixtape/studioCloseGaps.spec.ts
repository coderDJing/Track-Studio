import { describe, expect, it } from 'vitest'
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
})
