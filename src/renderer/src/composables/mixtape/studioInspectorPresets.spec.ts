import { describe, expect, it } from 'vitest'
import {
  STUDIO_STEM_PRESETS,
  STUDIO_TONE_PRESETS,
  hasFxStudioPreset,
  resolveActiveStudioPresetList,
  stepStudioInspectorCategory,
  stepStudioInspectorPreset
} from './studioInspectorPresets'

describe('studioInspectorPresets', () => {
  it('identifies FX-backed tone presets while excluding plain EQ/crossfade presets', () => {
    expect(hasFxStudioPreset('crossfade')).toBe(false)
    expect(hasFxStudioPreset('low')).toBe(false)
    expect(hasFxStudioPreset('echoOut')).toBe(true)
    expect(hasFxStudioPreset('hpfSweep')).toBe(true)
  })

  it('resolves category preset lists and wraps forward/backward across presets', () => {
    expect(resolveActiveStudioPresetList('stems')).toBe(STUDIO_STEM_PRESETS)
    expect(resolveActiveStudioPresetList('curves')).toBe(STUDIO_TONE_PRESETS)
    expect(stepStudioInspectorPreset(STUDIO_STEM_PRESETS, null, 1)).toBe('stemBlend')
    expect(stepStudioInspectorPreset(STUDIO_STEM_PRESETS, null, -1)).toBe('stemFull')
    expect(stepStudioInspectorPreset(STUDIO_STEM_PRESETS, 'stemFull', 1)).toBe('stemBlend')
    expect(stepStudioInspectorPreset(STUDIO_STEM_PRESETS, 'stemBlend', -1)).toBe('stemFull')
  })

  it('steps transition inspector categories within bounds', () => {
    expect(stepStudioInspectorCategory('curves', -1)).toBeNull()
    expect(stepStudioInspectorCategory('curves', 1)).toBe('stems')
    expect(stepStudioInspectorCategory('stems', 1)).toBe('effects')
    expect(stepStudioInspectorCategory('effects', 1)).toBeNull()
  })
})
