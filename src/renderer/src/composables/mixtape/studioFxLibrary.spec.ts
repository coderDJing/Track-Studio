import { afterEach, expect, it, vi } from 'vitest'
import {
  readStudioFxRanges,
  studioFxGroups,
  studioMixerEffects
} from '@shared/mixtapeStudioTransitionFx'
import {
  applyLibraryPreset,
  filterFxLibrary,
  fxLibraryId,
  fxLibraryItems,
  readFxLibrary,
  type FxLibraryItem,
  type FxLibraryScope
} from './studioFxLibrary'
import { starterFxPresets } from './studioFxStarterPresets'
import { saveFxPreset } from './studioFxPresets'
import type { StudioTransitionFxControls } from './useStudioTransitionFx'

afterEach(() => vi.unstubAllGlobals())
const bank = { id: 'mixer', items: studioMixerEffects }
const label = (key: string) => (key === 'trans' ? '切音' : key)
it('keeps every factory curve and secondary setting after project serialization', () => {
  const starters = fxLibraryItems([], {}, {}, label)
  expect(starters.length).toBeGreaterThanOrEqual(16)
  expect(new Set(starters.map(fxLibraryId)).size).toBe(starters.length)
  for (const group of Object.values(studioFxGroups)) {
    expect(
      starters.some((p) => group.some((e) => e === p.effect)),
      group.join()
    ).toBe(true)
  }
  for (const { name, effect, range } of starterFxPresets) {
    expect(readStudioFxRanges({ [effect]: range })[effect], name).toEqual(range)
  }
})
it('filters across effect names, translations, beat lengths, saved names and legacy stars', () => {
  const storage = new Map([['mixtape.studio.fxPresets.v1.noise', '{']])
  vi.stubGlobal('localStorage', {
    getItem: storage.get.bind(storage),
    setItem: storage.set.bind(storage)
  })
  for (const effect of ['trans', 'filter'] as const)
    saveFxPreset(effect, 'Night Pulse', { beats: 16, range: { start: 0, end: 1 } })
  const catalog = readFxLibrary()
  expect(catalog.errors).toEqual(['noise'])
  expect(storage.get('mixtape.studio.fxPresets.v1.noise')).toEqual('{')
  const all = fxLibraryItems(catalog.items, { delay: { start: 0, end: 1 } }, { delay: 8 }, label)
  const filter = (scope: FxLibraryScope, query = '') =>
    filterFxLibrary(all, scope, bank, 'trans', query, label)
  expect(filter('personal').map((p) => p.effect)).toEqual(['trans', 'filter'])
  expect(filter('favorites')).toMatchObject([
    { effect: 'delay', beats: 8, range: { curve: expect.any(Array) } }
  ])
  expect(filter('bank', 'night')).toMatchObject([{ effect: 'trans' }])
  expect(filter('effect', 'filter')).toEqual([])
  expect(filter('all', '  16 切音 pULSe ')).toMatchObject([{ effect: 'trans', source: 'saved' }])
  expect(filter('all', 'MIXERECHO')).toMatchObject([{ effect: 'mixerEcho', source: 'starter' }])
})
it('lists pinned scratch patterns first and keeps the saved effect favorite separate', () => {
  const all = fxLibraryItems([], { scratch: { start: 0, end: 1 } }, {}, label, [
    'ECGA.GcEa',
    'DaDa'
  ])
  const select = (scope: FxLibraryScope) =>
    filterFxLibrary(all, scope, { id: 'scratch', items: ['scratch'] }, 'scratch', '', label)
  expect(
    select('effect')
      .slice(0, 2)
      .map((p) => p.range.scratch?.pattern)
  ).toEqual(['DaDa', 'ECGA.GcEa'])
  expect(select('favorites').map((p) => p.source)).toEqual(['starter', 'starter', 'favorite'])
  expect(select('personal')).toEqual([])
})
const item: FxLibraryItem = {
  effect: 'trans',
  name: 'gate',
  source: 'saved',
  beats: 7.5,
  range: {
    start: 0.2,
    end: 0.66,
    period: 0.25,
    curve: [
      { at: 0, amount: 1, gateWidth: 0.15 },
      { at: 1, amount: 0.2, gateWidth: 0.8 }
    ]
  }
}
function controls(): StudioTransitionFxControls {
  return {
    busy: false,
    selected: 'filter',
    select: vi.fn(),
    toggle: vi.fn(),
    setRange: vi.fn(),
    active: ['trans'],
    ranges: { trans: { start: 0.5, end: 0.75 } },
    apply: vi.fn(),
    playhead: () => 0,
    insertBlock: vi.fn(),
    newRange: vi.fn(() => ({ start: 0.3, end: 0.9 }))
  }
}
it('places a new track block by musical width and only replaces a selected matching block', () => {
  const fx = controls()
  expect(applyLibraryPreset(fx, item, 'track', true)).toBe(false)
  fx.selected = 'trans'
  expect(applyLibraryPreset(fx, item, 'track')).toBe(true)
  expect(fx.newRange).toHaveBeenCalledWith(7.5)
  expect(fx.insertBlock).toHaveBeenCalledWith('trans', { ...item.range, start: 0.3, end: 0.9 })
  expect(fx.apply).not.toHaveBeenCalled()
  expect(applyLibraryPreset(fx, item, 'track', true)).toBe(true)
  expect(fx.apply).toHaveBeenCalledWith('trans', { ...item.range, start: 0.5, end: 0.75 })
  fx.busy = true
  expect(applyLibraryPreset(fx, item, 'track')).toBe(false)
  expect(fx.insertBlock).toHaveBeenCalledTimes(1)
})
it('stretches on samples but retains the original transition window when reused', () => {
  const fx = controls()
  applyLibraryPreset(fx, item, 'sample')
  expect(fx.apply).toHaveBeenCalledWith('trans', { ...item.range, start: 0, end: 1 })
  applyLibraryPreset(fx, item, 'transition')
  expect(fx.apply).toHaveBeenLastCalledWith('trans', { ...item.range, start: 0.2, end: 0.66 })
})
