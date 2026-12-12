import { it, expect } from 'vitest'
import { moveFxPoint, shiftFxPoints } from './useStudioFxSelection'
const points = [0, 0.25, 0.5, 0.75, 1].map((at, i) => ({ at, amount: i / 5, feedbackScale: i / 6 }))
it('removes crossed points in both directions without mutating the drag source', () => {
  const forward = moveFxPoint(points, 1, 0.8, 0.56)
  expect(forward.curve.map((p) => p.at)).toEqual([0, 0.8, 1])
  expect(forward.curve[forward.index].feedbackScale).toBe(points[1].feedbackScale)
  expect(moveFxPoint(points, 3, 0.25, 0.4).curve.map((p) => p.at)).toEqual([0, 0.25, 1])
  expect(moveFxPoint(points, 1, 0.3, 0.6).curve).toHaveLength(5)
  expect(moveFxPoint(points, 1, 1, 0.7).curve.map((p) => p.at)).toEqual([0, 1])
  expect(moveFxPoint(points, 0, 0.75, 0.2).curve[0]).toEqual({
    at: 0,
    amount: 0.2,
    feedbackScale: 0
  })
})
it('bounds multi-point edits as a group and keeps anchors pinned', () => {
  const shifted = shiftFxPoints(points, { first: 1, last: 3 }, 0.5, 0.7)
  expect(shifted[3].at).toBeLessThan(1)
  expect(shifted[2].at - shifted[1].at).toBeCloseTo(0.25)
  expect(shifted[1].amount).toBeCloseTo(0.6)
  expect(shifted[3].amount).toBeCloseTo(1)
  expect(shiftFxPoints(points, { first: 0, last: 2 }, 0.02, 0)).toEqual(points)
})
