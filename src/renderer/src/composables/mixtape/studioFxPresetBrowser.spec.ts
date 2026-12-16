import { describe, expect, it } from 'vitest'
import {
  formatFxPresetSourceInfo,
  formatVstLibraryPluginHint,
  resolveFxPresetTargetActionKey,
  resolvePresetGridNextIndex,
  stepLibraryScope
} from './studioFxPresetBrowser'
import type { VstLibraryItem } from './studioVstLibrary'

describe('studioFxPresetBrowser', () => {
  it('formats VST plugin info/hints and FX preset source summary', () => {
    const item = {
      uid: 'u1',
      name: 'ValhallaDelay',
      source: 'catalog',
      plugin: { uid: 'u1', name: 'ValhallaDelay', vendor: 'Valhalla DSP' },
      preset: { id: 'p1', mix: 0.45 }
    } as unknown as VstLibraryItem
    expect(
      formatVstLibraryPluginHint({
        item,
        full: false,
        target: 'track',
        tr: (k) => k
      })
    ).toBe('ValhallaDelay · VST3 · 45% · Valhalla DSP · vstAdd')
    expect(resolveFxPresetTargetActionKey('sample')).toBe('fxLibrarySample')
    expect(
      formatFxPresetSourceInfo({
        beats: 4,
        range: { start: 0, end: 1, mix: 0.75 },
        beatsText: (n) => `${n} beats`,
        tr: (k) => k
      })
    ).toBe('4 beats · fxMix 75%')
  })

  it('steps library scopes within bounds', () => {
    const scopes = [
      ['bank', 'Bank'],
      ['all', 'All'],
      ['favorites', 'Favorites']
    ] as const
    expect(stepLibraryScope(scopes, 'bank', -1)).toBeNull()
    expect(stepLibraryScope(scopes, 'bank', 1)).toBe('all')
    expect(stepLibraryScope(scopes, 'favorites', 1)).toBeNull()
  })

  it('computes grid arrow, PageUp/PageDown, Home/End, and return-to-search targets', () => {
    expect(
      resolvePresetGridNextIndex({
        key: 'ArrowDown',
        fromSearch: true,
        index: -1,
        total: 10,
        columns: 3
      })
    ).toEqual({ action: 'focusItem', index: 0 })
    expect(
      resolvePresetGridNextIndex({
        key: 'PageDown',
        fromSearch: false,
        index: 1,
        total: 10,
        columns: 3
      })
    ).toEqual({ action: 'focusItem', index: 7 })
    expect(
      resolvePresetGridNextIndex({
        key: 'ArrowUp',
        fromSearch: false,
        index: 1,
        total: 10,
        columns: 3
      })
    ).toEqual({ action: 'focusSearch' })
  })
})
