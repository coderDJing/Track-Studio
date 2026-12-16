import { describe, expect, it } from 'vitest'
import { masterGainRange } from '@shared/mixtapeStudioExport'
import {
  EXPORT_PRESETS,
  formatExportRangeFilename,
  nudgeExportMasterGainDb,
  nudgeExportTailSec,
  resolveActiveExportPresetId,
  resolveExportBitDepth,
  resolveExportOutputFormat,
  stepExportListValue
} from './outputDialogControls'

describe('outputDialogControls', () => {
  it('matches active export presets across WAV cue sheet and compressed formats', () => {
    expect(EXPORT_PRESETS.map((p) => p.id)).toEqual([
      'club',
      'streaming',
      'video',
      'lossless',
      'master'
    ])
    expect(resolveActiveExportPresetId('wav24', 0, true)).toBe('club')
    expect(resolveActiveExportPresetId('wav24', 0, false)).toBe('')
    expect(resolveActiveExportPresetId('mp3', -1, true)).toBe('streaming')
    expect(resolveActiveExportPresetId('mp4', -1, false)).toBe('video')
    expect(resolveActiveExportPresetId('wav32f', 0, true)).toBe('master')
  })

  it('formats range-scoped filenames and clamps master gain / tail nudges', () => {
    expect(formatExportRangeFilename('Friday Set.wav', { start: 65, end: 98 })).toBe(
      'Friday Set · 1-05–1-38'
    )
    expect(formatExportRangeFilename('Friday Set.wav')).toBe('Friday Set.wav')
    expect(nudgeExportMasterGainDb(0, -1.5)).toBe(-1.5)
    expect(nudgeExportMasterGainDb(5, 20)).toBe(masterGainRange.max)
    expect(nudgeExportMasterGainDb(-5, -20)).toBe(masterGainRange.min)
    expect(nudgeExportTailSec(2, 2)).toBe(4)
    expect(nudgeExportTailSec('bad', 1.5, 2)).toBe(3.5)
    expect(nudgeExportTailSec(9.5, 3)).toBe(10)
  })

  it('steps list choices and resolves output format and bit depth', () => {
    expect(stepExportListValue(['full', 'loop', 'transition'], 'full', 0, 10)).toBe('loop')
    expect(stepExportListValue(['full', 'loop', 'transition'], 'full', 0, -10)).toBeUndefined()
    expect(resolveExportOutputFormat('wav24')).toBe('wav')
    expect(resolveExportOutputFormat('flac')).toBe('flac')
    expect(resolveExportBitDepth('wav32f')).toBe(32)
    expect(resolveExportBitDepth('wav24')).toBe(24)
    expect(resolveExportBitDepth('mp3')).toBe(16)
  })
})
