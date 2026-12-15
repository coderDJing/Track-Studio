import { describe, expect, it } from 'vitest'
import { formatChapterText, parseChapterLines } from './mixtapeChapterDialogFormat'

describe('mixtapeChapterDialogFormat', () => {
  const sample = '00:00 Artist A - Track 1\n03:42 Artist B - Track | 2'

  it('parses timestamped lines and formats YouTube, numbered, plain, and Markdown table outputs', () => {
    expect(parseChapterLines(sample)).toEqual([
      { time: '00:00', label: 'Artist A - Track 1' },
      { time: '03:42', label: 'Artist B - Track | 2' }
    ])
    expect(formatChapterText(sample, 'youtube')).toBe(sample)
    expect(formatChapterText(sample, 'numbered')).toBe(
      '01. [00:00] Artist A - Track 1\n02. [03:42] Artist B - Track | 2'
    )
    expect(formatChapterText(sample, 'plain')).toBe(
      '01. Artist A - Track 1\n02. Artist B - Track | 2'
    )
    expect(formatChapterText(sample, 'markdown')).toBe(
      '| # | Time | Track |\n| --- | --- | --- |\n| 1 | 00:00 | Artist A - Track 1 |\n| 2 | 03:42 | Artist B - Track \\| 2 |'
    )
  })
})
