import {
  clubCraftMixPresetFx,
  type ClubCraftMixPreset,
  type StudioTransitionPreset
} from './clubCraftTransitionPresets'
import type { StudioTransitionCategory } from './studioTransitionControls'

export const STUDIO_INSPECTOR_CATEGORIES = [
  { id: 'curves', label: 'mixtape.studio.curveTone' },
  { id: 'stems', label: 'mixtape.studio.curveStems' },
  { id: 'effects', label: 'mixtape.studio.curveEffects' }
] as const

export const STUDIO_TONE_PRESETS = [
  'crossfade',
  'low',
  'mid',
  'high',
  'bassSwap',
  'hardCut',
  'hpfSweep',
  'lpfSweep',
  'echoOut',
  'reverbWash',
  'brakeStop',
  'rollDrop',
  'backspinEcho',
  'gateSwap',
  'spiralWash'
] as const

export const STUDIO_STEM_PRESETS = [
  'stemBlend',
  'stemCrossfadeAll',
  'stemSwap',
  'stemFull'
] as const

export function hasFxStudioPreset(preset: StudioTransitionPreset): boolean {
  return (
    preset !== 'crossfade' &&
    preset !== 'low' &&
    preset !== 'mid' &&
    preset !== 'high' &&
    !!clubCraftMixPresetFx(preset as ClubCraftMixPreset)
  )
}

export function resolveActiveStudioPresetList(
  category: StudioTransitionCategory
): readonly StudioTransitionPreset[] {
  return category === 'stems' ? STUDIO_STEM_PRESETS : STUDIO_TONE_PRESETS
}

export function stepStudioInspectorPreset(
  list: readonly StudioTransitionPreset[],
  current: StudioTransitionPreset | null,
  delta: -1 | 1
): StudioTransitionPreset | null {
  if (!list.length) return null
  const currentIdx = current ? list.indexOf(current) : -1
  const nextIdx =
    currentIdx < 0
      ? delta > 0
        ? 0
        : list.length - 1
      : (currentIdx + delta + list.length) % list.length
  return list[nextIdx] ?? null
}

export function stepStudioInspectorCategory(
  current: StudioTransitionCategory,
  delta: -1 | 1
): StudioTransitionCategory | null {
  const idx = STUDIO_INSPECTOR_CATEGORIES.findIndex((item) => item.id === current)
  if (idx < 0) return null
  const next = STUDIO_INSPECTOR_CATEGORIES[idx + delta]
  return next ? next.id : null
}
