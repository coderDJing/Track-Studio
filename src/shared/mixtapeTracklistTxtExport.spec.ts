import { describe, expect, it } from 'vitest'
import { buildTracklistChaptersTxt, formatChapterTimestamp } from './mixtapeTracklistTxtExport'

describe('mixtapeTracklistTxtExport', () => {
  it('formats chapter timestamps for short and hour-long mixes', () => {
    expect(formatChapterTimestamp(0, false)).toBe('00:00')
    expect(formatChapterTimestamp(185, false)).toBe('03:05')
    expect(formatChapterTimestamp(185, true)).toBe('00:03:05')
    expect(formatChapterTimestamp(3725, true)).toBe('01:02:05')
  })

  it('builds YouTube/Mixcloud compatible chapter tracklist text', () => {
    const text = buildTracklistChaptersTxt({
      title: 'Late Night Club Set',
      totalDurationSec: 420,
      tracks: [
        { title: 'Opener', artist: 'Artist A', startSec: 2, bpm: 124, key: '8A' },
        { title: 'Peak', artist: 'Artist B', startSec: 190, bpm: 128, key: '9A' }
      ]
    })
    expect(text).toContain('Late Night Club Set')
    expect(text).toContain('2 Tracks · 07:00 · 124–128 BPM')
    // YouTube requires first chapter to start at 00:00
    expect(text).toContain('00:00 Artist A - Opener')
    expect(text).toContain('03:10 Artist B - Peak')
  })
})
