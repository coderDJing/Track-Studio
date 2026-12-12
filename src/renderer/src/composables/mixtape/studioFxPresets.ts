import {
  readStudioFxRanges,
  type StudioFxRange,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import type { InjectionKey, Ref } from 'vue'
import { defaultFxCurve } from './studioTransitionFxPlan'

export const fxPresetPanelKey: InjectionKey<
  Ref<((effect: StudioTransitionEffect) => void) | undefined>
> = Symbol('fxPresetPanel')
export type FxPreset = { name: string; beats: number; range: StudioFxRange }
const key = (effect: StudioTransitionEffect) => 'mixtape.studio.fxPresets.v1.' + effect
export function parseFxPresets(effect: StudioTransitionEffect, raw: unknown) {
  const items: FxPreset[] = []
  if (!Array.isArray(raw)) return items
  for (const item of raw) {
    if (
      !item ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      item.name.length > 48 ||
      !Number.isFinite(item.beats) ||
      item.beats <= 0 ||
      item.beats > 1000000
    )
      continue
    const range = readStudioFxRanges({ [effect]: item.range })[effect]
    const name = item.name.trim()
    if (!range?.curve || items.some((p) => p.name === name)) continue
    items.push({ name, beats: item.beats, range })
  }
  return items
}

export function readFxPresets(effect: StudioTransitionEffect) {
  return parseFxPresets(effect, JSON.parse(localStorage.getItem(key(effect)) ?? '[]'))
}

export function saveFxPreset(
  effect: StudioTransitionEffect,
  name: string,
  settings?: Pick<FxPreset, 'beats' | 'range'>
) {
  const items = readFxPresets(effect).filter((p) => p.name !== name.trim())
  if (settings) {
    const { range, beats } = settings
    const [item] = parseFxPresets(effect, [
      { name, beats, range: { ...range, curve: range.curve ?? defaultFxCurve(effect, beats) } }
    ])
    if (!item) throw new Error('Invalid effect preset')
    items.unshift(item)
  }
  localStorage.setItem(key(effect), JSON.stringify(items))
  return items
}
