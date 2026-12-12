// pnpm exec vitest run studioVstBlock
import { it, expect } from 'vitest'
import { gateVstInput, readVstSlots, vstBlockGain, type VstSlot } from '@shared/mixtapeVst'
import { editVstRange, warpVstLanes, fitVstBlock } from './studioVstBlock'
import { captureNamedVst, placeVstPreset } from './useVstFavorites'

const range = { start: 3, end: 5 }
const effect: VstSlot = {
  id: 'slot',
  uid: 'b'.repeat(32),
  name: 'Echo',
  bypass: false,
  mix: 0.4,
  range,
  lanes: [
    {
      id: 3,
      points: [
        [2, 0],
        [4, 1],
        [6, 0]
      ]
    },
    {
      id: 4,
      points: [
        [3, 0.3],
        [4.5, 0.8],
        [5, 0.3]
      ]
    },
    { id: 6, points: [[0, 0.45]] }
  ]
}

it('only accepts ordered finite windows, preserving old whole-track slots', () => {
  expect(readVstSlots([effect])).toEqual([effect])
  for (const end of [3, 1, NaN, Infinity, 86401])
    expect(readVstSlots([{ ...effect, range: { start: 3, end } }])).toEqual([])
  expect(readVstSlots([{ ...effect, range: undefined }])[0]).not.toHaveProperty('range')
})
it('keeps wet audio inside the block with smooth symmetric edges and no pre-roll', () => {
  const data = Float32Array.from([1, 1, 2, 2, 3, 3, 4, 4])
  gateVstInput(data, range, (i) => 2 + i)
  expect([...data]).toEqual([0, 0, 2, 2, 3, 3, 0, 0])
  for (const t of [2.5, 3, 5, 6]) expect(vstBlockGain(range, t)).toBe(0)
  expect(vstBlockGain(range, 3.0025)).toBeCloseTo(0.5)
  expect(vstBlockGain(range, 4.9975)).toBeCloseTo(0.5)
  expect(vstBlockGain({ start: 0, end: 0.004 }, 0.002)).toBe(1)
})
it('moves and stretches all axes in sync, limiting to the source and interpolating edges', () => {
  expect(editVstRange(range, 'move', -30, 12)).toEqual({ start: 0, end: 2 })
  expect(editVstRange(range, 'move', 30, 12)).toEqual({ start: 10, end: 12 })
  expect(editVstRange(range, 'start', 8, 12)).toEqual({ start: 4.95, end: 5 })
  const target = editVstRange(range, 'end', 2, 12)
  const out = warpVstLanes(effect.lanes, range, target, 12)
  expect(out[0].points).toEqual([
    [1, 0],
    [5, 1],
    [9, 0]
  ])
  expect(out[1].points).toEqual([
    [3, 0.3],
    [6, 0.8],
    [7, 0.3]
  ])
  expect(out[2]).toEqual(effect.lanes[2])
  expect(effect.lanes[1].points[1][0]).toEqual(4.5)
})
it('keeps the block and trimmed motion in a named preset, including at the destination edge', () => {
  const preset = captureNamedVst(effect, 4, 'Echo up', true)
  expect(preset.range).toEqual({ start: 0, end: 2 })
  expect(preset.lanes[0].points).toEqual([
    [0, 0.5],
    [1, 1],
    [2, 0.5]
  ])
  expect(fitVstBlock(8, 2, 9)).toEqual({ start: 7, end: 9 })
  expect(placeVstPreset(preset, 8, 9)[0].points).toEqual([
    [7, 0.5],
    [8, 1],
    [9, 0.5]
  ])
  expect(placeVstPreset(preset, 0, 1)[0].points).toEqual([
    [0, 0.5],
    [0.5, 1],
    [1, 0.5]
  ])
})
