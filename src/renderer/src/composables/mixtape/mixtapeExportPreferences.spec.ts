import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { readExportPreferences, rememberExportPreferences } from './mixtapeExportPreferences'

const values = new Map<string, string>()
beforeEach(() => {
  values.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k),
    setItem: (k: string, v: string) => values.set(k, v)
  })
})
afterEach(() => vi.unstubAllGlobals())
it('remembers full export format, zero tail and cue choice across MP3 and separate clip exports', () => {
  expect(readExportPreferences(false, 'wav')).toMatchObject({
    format: 'wav24',
    limiter: false,
    cueSheet: false,
    tailSec: undefined,
    videoAspect: '16:9',
    videoVisualizer: 'waveform'
  })
  rememberExportPreferences(false, {
    outputFormat: 'wav',
    bitDepth: 24,
    cueSheet: true,
    limiter: true,
    tailSec: 0
  })
  rememberExportPreferences(true, { outputFormat: 'wav', bitDepth: 32 })
  expect(readExportPreferences(false, 'wav')).toMatchObject({
    format: 'wav24',
    cueSheet: true,
    limiter: true,
    tailSec: 0
  })
  expect(readExportPreferences(true, 'mp3')).toMatchObject({
    format: 'wav32f',
    cueSheet: false,
    limiter: false,
    tailSec: undefined
  })
  rememberExportPreferences(false, {
    outputFormat: 'mp3',
    cueSheet: false,
    limiter: false,
    tailSec: 2
  })
  expect(readExportPreferences(false, 'wav')).toMatchObject({
    format: 'mp3',
    cueSheet: true,
    limiter: false,
    tailSec: 2
  })
  rememberExportPreferences(false, { outputFormat: 'wav', bitDepth: 32 })
  expect(readExportPreferences(false, 'wav').tailSec).toBeUndefined()
})
it('ignores damaged or unsupported stored settings', () => {
  for (const payload of [
    'null',
    '[]',
    '{',
    JSON.stringify({ tailSec: 15, format: 'ogg', limiter: 'false' })
  ]) {
    values.set('frkb_mixtape_studio_export_v1_mix', payload)
    expect(readExportPreferences(false, 'mp3')).toMatchObject({
      format: 'mp3',
      cueSheet: false,
      limiter: false,
      tailSec: undefined
    })
  }
})

it('keeps full-mix tail and CUE preferences when exporting a lossless region', () => {
  rememberExportPreferences(false, { outputFormat: 'wav', tailSec: 3, cueSheet: true })
  rememberExportPreferences(false, { outputFormat: 'flac', range: { start: 5, end: 7 } })
  expect(readExportPreferences(false, 'wav')).toMatchObject({
    format: 'flac',
    tailSec: 3,
    cueSheet: true,
    limiter: false
  })
  expect(readExportPreferences(true, 'flac').format).toBe('wav')
})
