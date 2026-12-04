import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { describe, expect, it } from 'vitest'
import {
  followingMashupShift,
  planFollowingMashup,
  spliceMashupClock
} from './insertFollowingMashup'

const flat = { bpmEnvelope: [], bpmEnvelopeDurationSec: 224 }
const rows = [
  { id: 'a', start: 0, end: 80, order: 1 },
  { id: 'b', start: 72, end: 152, order: 2, positionLockIds: ['join'] },
  { id: 'c', start: 144, end: 224, order: 3, positionLockIds: ['join'] }
]

describe('inserting a rehearsed match', () => {
  it('moves a locked pair together and keeps the original eight-second overlap', () => {
    const plan = planFollowingMashup(rows, 'a', 30)!
    expect([...plan.moving]).toEqual(['b', 'c'])
    expect(plan.boundary + followingMashupShift(flat, plan, 14, 168, 120)).toBe(90)
    expect(planFollowingMashup(rows, 'b', 100)).toBeNull()
  })

  it('keeps earlier material intact when the incoming track is shorter', () => {
    const plan = planFollowingMashup(
      [{ id: 'lead', start: 0, end: 45, order: 0 }, ...rows],
      'a',
      30
    )!
    expect(plan.boundary + followingMashupShift(flat, plan, 14, 42, 120)).toBe(45)
  })

  it('fits a native track by beat count across a ramp while retaining the downstream overlap', () => {
    const live = {
      bpmEnvelope: [
        { sec: 0, bpm: 100 },
        { sec: 100, bpm: 150 }
      ],
      bpmEnvelopeDurationSec: 100
    }
    const plan = planFollowingMashup(rows, 'a', 30)!
    const delta = followingMashupShift(live, plan, 14, 182, 120)
    const next = spliceMashupClock(live, 30, plan.boundary, delta, 200, 120)
    const grid = createMixtapeMasterGrid({ points: next.bpmEnvelope, fallbackBpm: 120 })
    expect(grid.mapSecToBeats(80 + delta) - grid.mapSecToBeats(14)).toBeCloseTo(182, 3)
  })

  it('preserves both the outgoing ramp and the later ramp with its material', () => {
    const live = {
      bpmEnvelope: [
        { sec: 0, bpm: 110 },
        { sec: 100, bpm: 130 }
      ],
      bpmEnvelopeDurationSec: 100,
      gridPhaseOffsetSec: 0.25
    }
    const next = spliceMashupClock(live, 30, 72, 18, 118, 120)
    expect(next.gridPhaseOffsetSec).toBe(0.25)
    expect(next.bpmEnvelope.map((p) => p.sec)).toEqual([0, 30, 90, 118])
    expect(next.bpmEnvelope.map((p) => p.bpm)).toEqual([110, 116, 124.4, 130])
  })
})
