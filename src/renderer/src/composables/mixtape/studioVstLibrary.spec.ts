// pnpm exec vitest run studioVstLibrary
import { it, expect } from 'vitest'
import { VST_MIX_ID, type VstSlot } from '@shared/mixtapeVst'
import { vstLibraryItems, vstPresetPlacement } from './studioVstLibrary'
import { captureVstFavorite } from './useVstFavorites'

const fx = { uid: 'a'.repeat(32), name: 'Studio Delay', vendor: 'Example Audio', version: '1' }
const other = { ...fx, uid: 'b'.repeat(32), name: 'Room' }
const saved: VstSlot = {
  id: 'my-delay',
  uid: fx.uid,
  name: 'Last Tap',
  mix: 0.37,
  bypass: false,
  range: { start: 0, end: 4 },
  lanes: [
    {
      id: 1,
      points: [
        [0, 0.1],
        [1, 0.8],
        [4, 0]
      ]
    },
    {
      id: VST_MIX_ID,
      points: [
        [0, 0],
        [3, 1],
        [4, 0.3]
      ]
    },
    { id: 3, points: [[0, 0.5]] }
  ]
}
it('combines installed plug-ins and saved gestures with per-plugin and multiword filtering', () => {
  const catalog = [fx, other]
  const favorites = [saved, { ...captureVstFavorite(saved, 0), name: fx.name }]
  const list = vstLibraryItems(catalog, favorites, 'vst', '', fx.uid)
  expect(list.map((r) => r.source)).toEqual(['saved', 'favorite', 'plugin'])
  expect(vstLibraryItems(catalog, favorites, 'all', ' eXAmple vst TaP   delay')).toEqual([list[0]])
  expect(vstLibraryItems(catalog, favorites, 'bank', '')).toEqual([])
  expect(vstLibraryItems(catalog, favorites, 'favorites', '')).toEqual([list[1]])
  expect(vstLibraryItems(catalog, favorites, 'personal', '')).toEqual([list[0]])
  expect(vstLibraryItems(catalog, favorites, 'vst', 'Room')).toMatchObject([{ plugin: other }])
})
it('preserves orphaned presets as unavailable even when a different plugin has the same name', () => {
  const rows = vstLibraryItems([{ ...other, name: fx.name }], [saved], 'personal', '')
  expect(rows[0].plugin).toBeUndefined()
  expect(rows[0].preset).toBe(saved)
})
it('keeps the saved width at a track cursor and moves the entire gesture back when space runs out', () => {
  const placed = vstPresetPlacement(saved, 9, 10, false)
  expect(placed.range).toEqual({ start: 6, end: 10 })
  expect(placed.lanes[0].points).toEqual([
    [6, 0.1],
    [7, 0.8],
    [10, 0]
  ])
  expect(placed.lanes[1].points).toEqual([
    [6, 0],
    [9, 1],
    [10, 0.3]
  ])
  expect(vstPresetPlacement(saved, 1, 2, false).range).toEqual({ start: 0, end: 2 })
  expect(saved.range).toEqual({ start: 0, end: 4 })
})
it('stretches both plugin and host automation across a clip while preserving static lanes', () => {
  const placed = vstPresetPlacement(saved, 1, 8, true)
  expect(placed.range).toEqual({ start: 0, end: 8 })
  expect(placed.lanes[0].points).toEqual([
    [0, 0.1],
    [2, 0.8],
    [8, 0]
  ])
  expect(placed.lanes[1].points).toEqual([
    [0, 0],
    [6, 1],
    [8, 0.3]
  ])
  expect(placed.lanes[2]).toEqual(saved.lanes[2])
  const full = vstPresetPlacement({ ...saved, range: undefined }, 3, 2, true)
  expect(full.range).toBeUndefined()
  expect(full.lanes[1].points).toEqual([
    [0, 0],
    [1.5, 1],
    [2, 0.3]
  ])
  expect(vstPresetPlacement(undefined, 2, 4, true)).toEqual({ lanes: [] })
})
