import { describe, expect, it } from 'vitest'
import {
  resolveChapterFormatByShortcut,
  resolveExportPresetByShortcut,
  resolveMasterSectionStep
} from './studioMasterKeyActions'

describe('studioMasterKeyActions', () => {
  it('steps across Master Bus, Track Mixer, and VST3 tabs while respecting disabled VST3', () => {
    expect(resolveMasterSectionStep('bus', 1, false)).toBe('mixer')
    expect(resolveMasterSectionStep('mixer', 1, false)).toBe('vst')
    expect(resolveMasterSectionStep('vst', 1, false)).toBe('vst')
    expect(resolveMasterSectionStep('vst', -1, false)).toBe('mixer')
    expect(resolveMasterSectionStep('mixer', -1, false)).toBe('bus')

    expect(resolveMasterSectionStep('mixer', 1, true)).toBe('mixer')
    expect(resolveMasterSectionStep('vst', -1, true)).toBe('bus')
  })

  it('maps 1-5 to export presets and rejects out-of-range keys', () => {
    expect(resolveExportPresetByShortcut('1')).toBe('club')
    expect(resolveExportPresetByShortcut('3')).toBe('video')
    expect(resolveExportPresetByShortcut('5')).toBe('master')
    expect(resolveExportPresetByShortcut('0')).toBeNull()
    expect(resolveExportPresetByShortcut('6')).toBeNull()
  })

  it('maps 1-6 to chapter export formats and rejects invalid keys', () => {
    expect(resolveChapterFormatByShortcut('1')).toBe('youtube')
    expect(resolveChapterFormatByShortcut('2')).toBe('soundcloud')
    expect(resolveChapterFormatByShortcut('6')).toBe('cue')
    expect(resolveChapterFormatByShortcut('7')).toBeNull()
  })
})
