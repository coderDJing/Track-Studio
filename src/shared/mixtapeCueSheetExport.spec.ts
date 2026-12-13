import { describe, expect, it } from 'vitest'
import { buildMixtapeCueSheet, formatCueIndexTime } from './mixtapeCueSheetExport'

describe('mixtapeCueSheetExport', () => {
  it('formats seconds into MM:SS:FF at 75 frames per second', () => {
    expect(formatCueIndexTime(0)).toBe('00:00:00')
    expect(formatCueIndexTime(65.5)).toBe('01:05:38')
    expect(formatCueIndexTime(3661)).toBe('61:01:00')
  })

  it('builds a valid standard CUE sheet with escaped metadata and track indices', () => {
    const cue = buildMixtapeCueSheet({
      title: 'Friday "Club" Mix',
      performer: 'DJ FRKB',
      audioFileName: 'Friday Club Mix.wav',
      tracks: [
        { title: 'Opener', artist: 'Artist A', startSec: 0 },
        { title: 'Peak Track', artist: 'Artist B', startSec: 185.2 }
      ]
    })
    expect(cue).toContain('PERFORMER "DJ FRKB"')
    expect(cue).toContain('TITLE "Friday \'Club\' Mix"')
    expect(cue).toContain('FILE "Friday Club Mix.wav" WAVE')
    expect(cue).toContain('  TRACK 01 AUDIO')
    expect(cue).toContain('    INDEX 01 00:00:00')
    expect(cue).toContain('  TRACK 02 AUDIO')
    expect(cue).toContain('    TITLE "Peak Track"')
    expect(cue).toContain('    PERFORMER "Artist B"')
    expect(cue).toContain('    INDEX 01 03:05:15')
  })
})
