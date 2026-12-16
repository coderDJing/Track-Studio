import type { StudioFxRange, StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import type { FxLibraryItem, FxPresetTarget } from './studioFxLibrary'
import type { LibraryScope, VstLibraryItem } from './studioVstLibrary'

export const FX_LIBRARY_SOURCE_LABEL = {
  saved: 'fxLibraryMine',
  starter: 'fxLibraryStarter',
  favorite: 'fxLibraryStar'
} as const

export function formatVstLibraryPluginInfo(
  item: VstLibraryItem,
  tr: (key: string) => string
): string {
  if (!item.plugin) return tr('vstLibraryMissing')
  const text = item.source === 'saved' ? item.plugin.name : item.plugin.vendor
  return [
    'VST3',
    item.width
      ? Number(item.width.toFixed(2)) + ' s'
      : item.preset
        ? Math.round(item.preset.mix * 100) + '%'
        : '',
    text
  ]
    .filter(Boolean)
    .join(' · ')
}

export function formatVstLibraryPluginHint(params: {
  item: VstLibraryItem
  full: boolean
  target: FxPresetTarget
  tr: (key: string) => string
}): string {
  const { item, full, target, tr } = params
  return [
    item.name,
    formatVstLibraryPluginInfo(item, tr),
    full
      ? tr('vstLibraryFull')
      : item.plugin
        ? target === 'sample'
          ? tr('fxLibrarySample')
          : item.width
            ? tr('vstMotionHint')
            : tr('vstAdd')
        : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

export function resolveFxPresetTargetActionKey(target: FxPresetTarget): string {
  return target === 'track'
    ? 'fxLibraryInsert'
    : target === 'sample'
      ? 'fxLibrarySample'
      : 'fxLibraryPair'
}

export function formatFxPresetSourceInfo(params: {
  beats: number
  range: StudioFxRange
  beatsText: (n: number) => string
  tr: (key: string) => string
}): string {
  const { beats, range, beatsText, tr } = params
  return beatsText(beats) + ' · ' + tr('fxMix') + ' ' + Math.round(100 * (range.mix ?? 1)) + '%'
}

export function formatFxLibraryItemHint(params: {
  item: FxLibraryItem
  actionText: string
  effectLabel: (effect: StudioTransitionEffect) => string
  tr: (key: string) => string
  formatPresetHint: (args: { name: string; beats: number; mix: number }) => string
}): string {
  const { item, actionText, effectLabel, tr, formatPresetHint } = params
  return (
    tr(FX_LIBRARY_SOURCE_LABEL[item.source]) +
    ' · ' +
    effectLabel(item.effect) +
    ' · ' +
    formatPresetHint({
      name: item.name,
      beats: Number(item.beats.toFixed(2)),
      mix: Math.round(100 * (item.range.mix ?? 1))
    }) +
    ' · ' +
    actionText
  )
}

export function stepLibraryScope(
  scopes: ReadonlyArray<readonly string[]>,
  current: LibraryScope,
  direction: -1 | 1
): LibraryScope | null {
  if (scopes.length < 2) return null
  const idx = scopes.findIndex(([id]) => id === current)
  if (idx < 0) return null
  const next = Math.max(0, Math.min(scopes.length - 1, idx + direction))
  return next !== idx ? (scopes[next][0] as LibraryScope) : null
}

export function resolvePresetGridNextIndex(params: {
  key: string
  fromSearch: boolean
  index: number
  total: number
  columns: number
}): { action: 'focusSearch' } | { action: 'focusItem'; index: number } | null {
  const { key, fromSearch, index, total, columns } = params
  if (total <= 0) return null
  const safeCols = Math.max(1, columns)
  if (fromSearch) {
    return key === 'ArrowDown' || key === 'PageDown' ? { action: 'focusItem', index: 0 } : null
  }
  let to: number
  switch (key) {
    case 'ArrowDown':
      to = index + safeCols
      break
    case 'ArrowUp':
      to = index - safeCols
      break
    case 'PageDown':
      to = index + safeCols * 2
      break
    case 'PageUp':
      to = index - safeCols * 2
      break
    case 'ArrowLeft':
      to = Math.max(0, index - 1)
      break
    case 'ArrowRight':
      to = index + 1
      break
    case 'Home':
      to = 0
      break
    case 'End':
      to = total - 1
      break
    default:
      return null
  }
  if (to < 0) return { action: 'focusSearch' }
  return { action: 'focusItem', index: Math.min(to, total - 1) }
}
