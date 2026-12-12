// pnpm exec vitest run useVstFavorites
import { describe, expect, it } from 'vitest'
import { readVstSlots, type VstSlot } from '@shared/mixtapeVst'
import {
  captureNamedVst,
  captureVstFavorite,
  placeVstPreset,
  readVstFavorites,
  vstMotionRange
} from './useVstFavorites'

const uid = 'a'.repeat(32)
const slot: VstSlot = {
  uid,
  id: 'slot',
  name: 'FX',
  bypass: true,
  mix: 0.3,
  state: 'v1:' + uid + ':' + 'c'.repeat(64) + ':AAAA',
  lanes: [
    {
      id: 7,
      points: [
        [0, 0],
        [4, 0],
        [6, 1],
        [10, 1]
      ]
    },
    {
      id: 9,
      points: [
        [0, 1],
        [5, 1],
        [8, 0],
        [11, 0]
      ]
    },
    { id: 3, points: [[0, 0.7]] }
  ]
}
describe('reusable plugin presets', () => {
  it('keeps named sounds alongside the original quick save, including private state', () => {
    const quick = captureVstFavorite(slot, 5)
    const one = captureNamedVst(slot, 5, '  Fade up ', true)
    const two = captureNamedVst(slot, 5, 'Still', false)
    expect(readVstFavorites([quick, one, two, quick, { ...slot, mix: 2 }])).toEqual([
      quick,
      one,
      two
    ])
    expect(one).toMatchObject({ name: 'Fade up', state: slot.state, mix: 0.3, bypass: false })
    expect(two.lanes).toEqual(quick.lanes)
    expect(vstMotionRange(two.lanes)).toBeUndefined()
    expect(slot.lanes[0].points).toHaveLength(4)
  })
  it('aligns lanes at the first gesture, retaining relative timing', () => {
    const preset = captureNamedVst(slot, 0, 'XY', true)
    expect(vstMotionRange(preset.lanes)).toEqual({ start: 0, end: 4, width: 4 })
    expect(placeVstPreset(preset, 8, 32)).toEqual([
      {
        id: 7,
        points: [
          [8, 0],
          [10, 1]
        ]
      },
      {
        id: 9,
        points: [
          [9, 1],
          [12, 0]
        ]
      },
      { id: 3, points: [[0, 0.7]] }
    ])
    expect(placeVstPreset(preset, 31, 32)[1].points).toEqual([
      [29, 1],
      [32, 0]
    ])
    const lanes = placeVstPreset(preset, 1, 2)
    expect(lanes[1].points).toEqual([
      [0.5, 1],
      [2, 0]
    ])
    expect(readVstSlots([{ ...preset, lanes }])).toHaveLength(1)
    expect(preset.lanes[0].points).toEqual([
      [0, 0],
      [2, 1]
    ])
  })
})
