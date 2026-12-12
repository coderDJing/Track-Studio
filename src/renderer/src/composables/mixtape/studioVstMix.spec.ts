// pnpm exec vitest run studioVstMix
import { it, expect } from 'vitest'
import {
  readVstLanes,
  readVstSlots,
  vstWetCurve,
  nativeVstLanes,
  activeVstSlot,
  VST_MIX_ID,
  type VstSlot
} from '@shared/mixtapeVst'
import { captureVstFavorite, captureNamedVst, placeVstPreset } from './useVstFavorites'
const slot: VstSlot = {
  id: 'delay',
  uid: '1'.repeat(32),
  name: 'Delay',
  mix: 0,
  bypass: false,
  lanes: [
    { id: 0xffffffff, points: [[0, 0.4]] },
    {
      id: VST_MIX_ID,
      points: [
        [1, 0],
        [2, 1],
        [3, 0]
      ]
    }
  ]
}
it('persists host automation without admitting host IDs into the plugin protocol', () => {
  expect(readVstSlots([slot])).toEqual([slot])
  expect(nativeVstLanes(slot)).toEqual([slot.lanes[0]])
  expect(readVstLanes(slot.lanes)).toEqual([])
  expect(readVstSlots([{ ...slot, lanes: [slot.lanes[1], slot.lanes[1]] }])).toEqual([])
  expect(readVstSlots([{ ...slot, lanes: [{ id: -2, points: [[0, 0.5]] }] }])).toEqual([])
})
it('renders wet motion from a dry base with the same smoothing as block edges', () => {
  expect(activeVstSlot(slot)).toBe(true)
  expect(activeVstSlot({ ...slot, bypass: true })).toBe(false)
  expect(
    activeVstSlot({
      ...slot,
      mix: 1,
      lanes: [
        {
          id: VST_MIX_ID,
          points: [
            [0, 0],
            [2, 0]
          ]
        }
      ]
    })
  ).toBe(false)
  const curve = vstWetCurve({ ...slot, range: { start: 1.5, end: 3 } })!
  expect(curve(1.25)).toBe(0)
  expect(curve(1.5025)).toBeCloseTo(0.5025 * 0.5)
  expect(curve(2)).toBe(1)
  expect(curve(2.5)).toBe(0.5)
})
it('quick save samples mix at the cursor and a named motion preserves its timing', () => {
  const quick = captureVstFavorite(slot, 1.4)
  expect(quick.mix).toBeCloseTo(0.4)
  expect(quick.lanes).toEqual([slot.lanes[0]])
  const motion = captureNamedVst(slot, 1, 'rise', true)
  const placed = placeVstPreset(motion, 5, 10)
  expect(placed[1]).toEqual({
    id: VST_MIX_ID,
    points: [
      [5, 0],
      [6, 1],
      [7, 0]
    ]
  })
})
