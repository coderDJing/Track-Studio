import { describe, expect, it } from 'vitest'
import {
  formatChapterText,
  parseChapterLines,
  resolveChapterDownloadMeta,
  toCueIndexTime
} from './mixtapeChapterDialogFormat'

const SAMPLE_SOURCE = [
  '0:00 Bicep - Glue',
  '4:18 Fred again.. - Delilah (pull me out of this)',
  '1:05:30 Disclosure - Latch ("VIP" Edit)'
].join('\n')

describe('mixtapeChapterDialogFormat', () => {
  it('parses standard M:SS and H:MM:SS chapter lines', () => {
    expect(parseChapterLines(SAMPLE_SOURCE)).toEqual([
      { time: '0:00', label: 'Bicep - Glue' },
      { time: '4:18', label: 'Fred again.. - Delilah (pull me out of this)' },
      { time: '1:05:30', label: 'Disclosure - Latch ("VIP" Edit)' }
    ])
  })

  it('formats SoundCloud / Mixcloud bracketed timestamps with zero-padded fields', () => {
    expect(formatChapterText(SAMPLE_SOURCE, 'soundcloud')).toBe(
      [
        '[00:00] Bicep - Glue',
        '[04:18] Fred again.. - Delilah (pull me out of this)',
        '[01:05:30] Disclosure - Latch ("VIP" Edit)'
      ].join('\n')
    )
  })

  it('formats Red Book CUE sheet with cumulative MM:SS:00 index and performer splitting', () => {
    expect(toCueIndexTime('1:05:30')).toBe('65:30:00')
    expect(formatChapterText(SAMPLE_SOURCE, 'cue')).toBe(
      [
        'REM GENRE "DJ Mix"',
        'TITLE "Mixtape"',
        'FILE "mixtape.wav" WAVE',
        '  TRACK 01 AUDIO',
        '    TITLE "Glue"',
        '    PERFORMER "Bicep"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Delilah (pull me out of this)"',
        '    PERFORMER "Fred again.."',
        '    INDEX 01 04:18:00',
        '  TRACK 03 AUDIO',
        '    TITLE "Latch (\'VIP\' Edit)"',
        '    PERFORMER "Disclosure"',
        '    INDEX 01 65:30:00'
      ].join('\n')
    )
  })

  it('resolves download extension and mime type per format', () => {
    expect(resolveChapterDownloadMeta('youtube').filename).toBe('chapters.txt')
    expect(resolveChapterDownloadMeta('markdown').filename).toBe('chapters.md')
    expect(resolveChapterDownloadMeta('cue').filename).toBe('chapters.cue')
  })
})
