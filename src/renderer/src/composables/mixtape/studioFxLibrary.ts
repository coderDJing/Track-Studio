import {
  studioTransitionEffects,
  type StudioTransitionEffect,
  type StudioFxRanges
} from '@shared/mixtapeStudioTransitionFx'
import { readFxPresets, type FxPreset } from './studioFxPresets'
import type { StudioTransitionFxControls } from './useStudioTransitionFx'
import { defaultFxCurve } from './studioTransitionFxPlan'
import { starterFxPresets } from './studioFxStarterPresets'

export type FxLibraryItem = FxPreset & {
  pinned?: boolean
  effect: StudioTransitionEffect
  source: 'saved' | 'favorite' | 'starter'
}
export type FxLibraryScope = 'bank' | 'effect' | 'all' | 'personal' | 'favorites'
export type FxLibraryBank = { id: string; items: readonly StudioTransitionEffect[] }
export const fxLibraryId = (item: FxLibraryItem) =>
  JSON.stringify([item.source, item.effect, item.name])

// Keep the original per-effect storage. A broken entry in one category must not
// hide the other categories or cause a write to the damaged key.
export function readFxLibrary() {
  const items: FxLibraryItem[] = []
  const errors: StudioTransitionEffect[] = []
  for (const effect of studioTransitionEffects) {
    try {
      for (const item of readFxPresets(effect)) items.push({ ...item, effect, source: 'saved' })
    } catch {
      errors.push(effect)
    }
  }
  return { items, errors }
}
export function fxLibraryItems(
  items: FxLibraryItem[],
  favorites: StudioFxRanges,
  lengths: Partial<Record<StudioTransitionEffect, number>>,
  translate: (key: string) => string,
  pins: readonly string[] = []
) {
  const rows = items.slice()
  for (const effect of studioTransitionEffects) {
    const range = favorites[effect]
    if (!range) continue
    const beats = lengths[effect] ?? 4
    rows.push({
      name: translate('fxLibraryStar'),
      source: 'favorite',
      effect,
      beats,
      range: { ...range, curve: range.curve ?? defaultFxCurve(effect, beats) }
    })
  }
  for (const item of starterFxPresets)
    rows.push({
      ...item,
      source: 'starter',
      name: translate(item.name),
      ...(item.range.scratch && pins.includes(item.range.scratch.pattern) && { pinned: true })
    })
  return rows
}
export function filterFxLibrary(
  items: FxLibraryItem[],
  scope: FxLibraryScope,
  bank: FxLibraryBank,
  effect: StudioTransitionEffect,
  query: string,
  label: (key: StudioTransitionEffect) => string
) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return items
    .filter((item) => {
      if (scope === 'bank' && !bank.items.includes(item.effect)) return false
      if (scope === 'effect' && item.effect !== effect) return false
      if (scope === 'personal' && item.source !== 'saved') return false
      if (scope === 'favorites' && item.source !== 'favorite' && !item.pinned) return false
      if (!words.length) return true
      const text = [item.name, label(item.effect), item.effect, Number(item.beats.toFixed(2))]
        .join(' ')
        .toLowerCase()
      return words.every((word) => text.includes(word))
    })
    .sort(
      (a, b) =>
        Number(b.effect === effect) - Number(a.effect === effect) ||
        Number(!!b.pinned) - Number(!!a.pinned)
    )
}
export type FxPresetTarget = 'track' | 'sample' | 'transition'
export function applyLibraryPreset(
  fx: StudioTransitionFxControls,
  item: FxLibraryItem,
  target: FxPresetTarget,
  replace = false
) {
  if (fx.busy) return false
  const { effect, beats, range } = item
  if (replace) {
    if (fx.selected !== effect || !fx.active.includes(effect)) return false
    const { start, end } = fx.ranges[effect] ?? { start: 0, end: 1 }
    fx.apply(effect, { ...range, start, end })
  } else if (target === 'track') {
    if (!fx.insertBlock || !fx.newRange) return false
    fx.insertBlock(effect, { ...range, ...fx.newRange(beats) })
  } else {
    fx.apply(effect, target === 'sample' ? { ...range, start: 0, end: 1 } : range)
  }
  return true
}
