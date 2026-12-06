import { describe, it, expect } from 'vitest'
import { planTransitionMove } from './transitionMove'
import type { MixtapeTrack } from './types'
const source = (id: string, startSec: number, fields: Partial<MixtapeTrack>) => ({
  track: { id, ...fields } as MixtapeTrack,
  startSec,
  duration: 20,
  baseDuration: 20
})
const point = (sec: number, gain: number) => ({ sec, gain })
const pair = { start: 8, end: 18 }
describe('moving a transition', () => {
  it('translates both sides of a hard switch and its filter while retaining song anchors', () => {
    const a = source('a', 0, {
      bassEnvelope: [point(0, 1), point(12, 1), point(12, 0.0001), point(20, 0.0001)],
      filterOuts: [{ startSec: 10, cutSec: 12, endSec: 20 }]
    })
    const b = source('b', 8, {
      vocalEnvelope: [point(0, 0.0001), point(4, 0.0001), point(4, 1), point(20, 1)]
    })
    const plan = planTransitionMove(pair, [a, b], true)!
    expect([plan.first, plan.last, plan.min, plan.max]).toEqual([10, 12, -2, 6])
    const changes = plan.changes(1)
    expect(changes.find((c) => c.field === 'filterOuts')?.after).toEqual([
      { startSec: 11, cutSec: 13, endSec: 20 }
    ])
    expect(changes.find((c) => c.id === 'b')?.after).toEqual([
      point(0, 0.0001),
      point(5, 0.0001),
      point(5, 1),
      point(20, 1)
    ])
    expect(a.track.bassEnvelope![1].sec).toBe(12)
  })
  it('preserves outside control points, inactive bands, and unrelated ranges', () => {
    const track = source('a', 0, {
      lowEnvelope: [
        point(0, 1),
        point(7, 1),
        point(10, 0.9),
        point(14, 0.4),
        point(19, 0.5),
        point(20, 0.5)
      ],
      bassEnvelope: [point(0, 1), point(12, 0.2)],
      volumeMuteSegments: [
        { startSec: 9, endSec: 11 },
        { startSec: 19, endSec: 20 }
      ]
    })
    const plan = planTransitionMove(pair, [track], false)!
    expect(plan.min).toBe(-1)
    expect(plan.max).toBe(4)
    expect(plan.changes(1).find((c) => c.field === 'lowEnvelope')?.after).toEqual([
      point(0, 1),
      point(7, 1),
      point(11, 0.9),
      point(15, 0.4),
      point(19, 0.5),
      point(20, 0.5)
    ])
    expect(plan.changes(1).some((c) => c.field === 'bassEnvelope')).toBe(false)
  })
  it('preserves automation outside a selected loop occurrence', () => {
    const a = source('a', 0, {
      loopSegments: [{ startSec: 4, endSec: 8, repeatCount: 1 }],
      lowEnvelope: [point(0, 1), point(6, 0.4), point(20, 0.4)]
    })
    const plan = planTransitionMove({ start: 8, end: 12 }, [{ ...a, duration: 24 }], false)!
    expect([plan.min, plan.max]).toEqual([0, 0])
  })
})
