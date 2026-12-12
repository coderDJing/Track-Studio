import type { VstSlot, VstEffect } from '@shared/mixtapeVst'
import { vstMotionRange, placeVstPreset } from './useVstFavorites'
import { fitVstBlock, blockLength, warpVstLanes } from './studioVstBlock'
import type { useStudioVst } from './useStudioVst'
import type { FxLibraryScope } from './studioFxLibrary'

export type VstRack = ReturnType<typeof useStudioVst>
export type LibraryScope = FxLibraryScope | 'vst'
export type VstLibraryItem = {
  uid: string
  name: string
  plugin?: VstEffect
  preset?: VstSlot
  width?: number
  source: 'saved' | 'favorite' | 'plugin'
}
export function vstLibraryItems(
  effects: VstEffect[],
  favorites: VstSlot[],
  scope: LibraryScope,
  query: string,
  filterUid = ''
) {
  const rows: VstLibraryItem[] = []
  if (scope === 'bank' || scope === 'effect') return rows
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const catalog = new Map(effects.map((e) => [e.uid, e]))
  function append(uid: string, name: string, source: VstLibraryItem['source'], preset?: VstSlot) {
    if (scope === 'vst' && filterUid && uid !== filterUid) return
    const plugin = catalog.get(uid)
    const width = preset?.range
      ? blockLength(preset.range)
      : preset && vstMotionRange(preset.lanes)?.width
    const text = ['VST3', name, plugin?.name, plugin?.vendor, width].join(' ').toLowerCase()
    if (words.every((w) => text.includes(w)))
      rows.push({ uid, name, plugin, preset, width, source })
  }
  for (const preset of favorites) {
    const star = preset.id === preset.uid
    if ((scope === 'favorites' && !star) || (scope === 'personal' && star)) continue
    append(preset.uid, preset.name, star ? 'favorite' : 'saved', preset)
  }
  if (scope === 'vst') for (const plugin of effects) append(plugin.uid, plugin.name, 'plugin')
  return rows
}

// VST automation runs on the source clock. A sample has a zero-based editing
// window, translated back to file time only by storeSampleVst at commit.
export function vstPresetPlacement(
  preset: VstSlot | undefined,
  cursor: number,
  duration: number,
  sample: boolean
): Pick<VstSlot, 'range' | 'lanes'> {
  if (!preset) return { lanes: [] }
  const length = Math.min(duration, 86400)
  const span = preset.range ?? vstMotionRange(preset.lanes)
  if (sample && span) {
    const full = { start: 0, end: length }
    return {
      ...(preset.range ? { range: full } : {}),
      lanes: warpVstLanes(preset.lanes, span, full, length)
    }
  }
  return {
    ...(preset.range ? { range: fitVstBlock(cursor, blockLength(preset.range), length) } : {}),
    lanes: placeVstPreset(preset, cursor, length)
  }
}
