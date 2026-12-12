// pnpm exec vitest run studioVstCurve
import { it, expect } from 'vitest'
import { vstTrajectory } from './studioVstCurve'

it('draws the XY path inside the current view using both parameters’ breakpoints', () => {
  expect(
    vstTrajectory(
      [
        [0, 0],
        [2, 1]
      ],
      [
        [0, 0],
        [1, 1],
        [2, 0]
      ],
      { left: 0.5, width: 1 }
    )
  ).toBe('25,50 50,0 75,50')
  expect(vstTrajectory([[0, 0]], [[0, 1]], { left: 0, width: 1 })).toBe('')
})
import { captureVstFavorite } from './useVstFavorites'

it('captures a reusable setting without copying track timing, bypass or instance id', () => {
  const slot = {
    id: 'instance',
    uid: 'a'.repeat(32),
    name: 'gain',
    mix: 0.4,
    bypass: true,
    lanes: [
      {
        id: 3,
        points: [
          [0, 0],
          [2, 1]
        ] as VstPoint[]
      }
    ]
  }
  const copy = captureVstFavorite(slot, 1)
  expect(copy).toMatchObject({
    id: slot.uid,
    mix: 0.4,
    bypass: false,
    lanes: [{ id: 3, points: [[0, 0.5]] }]
  })
  expect(slot.lanes[0].points).toHaveLength(2)
})
import { thinVstMotion, vstStep, vstTouch, vstViewport, vstWrite } from './studioVstCurve'
import { VST_POINTS, vstValue, readVstLanes, type VstPoint } from '@shared/mixtapeVst'

it('punches in twice without rewriting the automation between touches', () => {
  const base: VstPoint[] = [
    [0, 0.15],
    [1, 0.8],
    [2, 0.1],
    [3, 0.5]
  ]
  const a = vstTouch(
    base,
    [
      [0, 0.3],
      [0.7, 0.2]
    ],
    3
  )
  const b = vstTouch(
    a,
    [
      [2.5, 0.4],
      [3, 1]
    ],
    3
  )
  expect(vstValue(b, 0.7)).toBe(0.2)
  expect(vstValue(b, 1)).toBe(0.8)
  expect(vstValue(b, 2)).toBe(0.1)
  expect(vstValue(b, 3)).toBe(1)
  expect(readVstLanes([{ id: 1, points: b }])).toHaveLength(1)
})

it('zooms around the edit and cannot scroll past the track', () => {
  expect(vstViewport(120, -2, 8)).toEqual({ left: 0, width: 8 })
  expect(vstViewport(120, 119, 8)).toEqual({ left: 112, width: 8 })
  expect(vstViewport(120, 119, 145)).toEqual({ left: 0, width: 120 })
  expect(vstViewport(0.12, 1, 0.1)).toEqual({ left: 0, width: 0.12 })
})
it('allows crossing or merging points and preserves discrete parameter steps', () => {
  const points: VstPoint[] = [
    [0, 0],
    [3, 0.25],
    [5, 0.5]
  ]
  expect(vstWrite(points, 6, 0.75, 1)).toEqual([
    [0, 0],
    [5, 0.5],
    [6, 0.75]
  ])
  expect(vstWrite(points, 3, 1, 2)).toEqual([
    [0, 0],
    [3, 1]
  ])
  expect(vstValue(points, 4)).toBe(0.375)
  expect(vstStep(0.63, 4)).toBe(0.75)
  expect(vstStep(-0.6, 4)).toBe(0)
  expect(vstStep(1.1, 0)).toBe(1)
})
it('bounds long takes without losing the endpoints or a short peak', () => {
  const points = thinVstMotion(Array.from({ length: 480 }, (_, i) => [i / 60, i === 161 ? 1 : 0]))
  expect(points.length).toBe(VST_POINTS)
  expect(points[0]).toEqual([0, 0])
  expect(points.at(-1)).toEqual([479 / 60, 0])
  expect(vstValue(points, 161 / 60)).toBe(1)
  const lane = { id: 3, points }
  expect(readVstLanes([lane])).toEqual([lane])
  expect(readVstLanes([lane, lane])).toEqual([])
})
