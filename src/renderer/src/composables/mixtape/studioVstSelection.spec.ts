// pnpm exec vitest run studioVstSelection
import { it, expect } from 'vitest'
import { VST_POINTS, type VstPoint } from '@shared/mixtapeVst'
import {
  moveVstPoints,
  selectVstPoints,
  pasteVstPoints,
  vstPointClipboard
} from './studioVstSelection'
const curve: VstPoint[] = [
  [0, 0],
  [1, 0.25],
  [2, 0.5],
  [3, 0.75],
  [4, 0.25],
  [5, 0.5]
]
it('selects the full interval, even when drawing backwards across unrendered handles', () => {
  expect(selectVstPoints(curve, 4, 1)).toEqual({ first: 1, last: 4 })
  expect(selectVstPoints(curve, 2, 2)).toEqual({ first: 2, last: 2 })
  expect(selectVstPoints(curve, 0.1, 0.2)).toBeUndefined()
})
it('merges swept points and restores the original when reversing the drag', () => {
  const range = { first: 1, last: 1 }
  expect(moveVstPoints(curve, range, 3, 0.2, 7, 0)).toEqual({
    points: [
      [0, 0],
      [4, 0.45],
      [5, 0.5]
    ],
    selection: range
  })
  expect(moveVstPoints(curve, range, 0, 0, 7, 0).points).toEqual(curve)
  const back = moveVstPoints(curve, { first: 4, last: 4 }, -3, 0.25, 7, 0)
  expect(back.points).toEqual([
    [0, 0],
    [1, 0.5],
    [5, 0.5]
  ])
  expect(back.selection).toEqual(range)
  expect(moveVstPoints(curve, { first: 0, last: 0 }, 2, 0.4, 7, 0).points[0]).toEqual([0, 0.4])
})
it('clamps a group as a unit and snaps values for stepped parameters', () => {
  const result = moveVstPoints(curve, { first: 2, last: 3 }, 10, 0.95, 6, 4)
  expect(result.points).toEqual([
    [0, 0],
    [1, 0.25],
    [5, 0.75],
    [6, 1]
  ])
  expect(result.selection).toEqual({ first: 2, last: 3 })
  expect(moveVstPoints(curve, { first: 2, last: 3 }, -0.5, -0.18, 6, 4).points.slice(2, 4)).toEqual(
    [
      [1.5, 0.25],
      [2.5, 0.5]
    ]
  )
})
it('keeps automation outside the pasted phrase and fits it to a shorter block', () => {
  const copy = curve.slice(1, 4)
  const pasted = pasteVstPoints(curve, copy, 4.8, { start: 0, end: 5 }, 0)!
  expect(pasted.points).toEqual([...curve.slice(0, 3), [3, 0.25], [4, 0.5], [5, 0.75]])
  expect(pasted.selection).toEqual({ first: 3, last: 5 })
  expect(pasteVstPoints(curve, copy, 0, { start: 2, end: 3 }, 4)?.points).toEqual([
    ...curve.slice(0, 2),
    [2, 0.25],
    [2.5, 0.5],
    [3, 0.75],
    ...curve.slice(4)
  ])
  const owner = {}
  vstPointClipboard(owner).write(copy)
  expect(vstPointClipboard({}).read()).toBeUndefined()
  const fragment = vstPointClipboard(owner).read()!
  expect(fragment).toEqual(copy)
  expect(fragment[0]).not.toBe(copy[0])
})
it('rejects an overfull paste atomically, allowing replacement in a full lane', () => {
  const max = Array.from({ length: VST_POINTS }, (_, i): VstPoint => [i, 0])
  const block = { start: 0, end: 200 }
  expect(pasteVstPoints(max, [[1, 0.25]], 1.5, block, 0)).toBeUndefined()
  expect(pasteVstPoints(max, [[1, 0.25]], 1, block, 0)?.points[1]).toEqual([1, 0.25])
})
