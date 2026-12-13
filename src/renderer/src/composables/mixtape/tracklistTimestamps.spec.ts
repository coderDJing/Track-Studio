import { describe, expect, it } from 'vitest'
import { formatTracklistTimestamps } from './tracklistTimestamps'

describe('formatTracklistTimestamps', () => {
  it('formats MM:SS YouTube chapter lines with artist and title', () => {
    const text = formatTracklistTimestamps(
      [
        { startSec: 0, artist: 'Daft Punk', title: 'One More Time' },
        { startSec: 185.7, artist: '  Modjo  ', title: 'Lady' },
        { startSec: 392, artist: '', title: 'Untitled ID' }
      ],
      600
    )
    expect(text).toBe(
      ['00:00 Daft Punk - One More Time', '03:05 Modjo - Lady', '06:32 Untitled ID'].join('\n')
    )
  })

  it('switches to H:MM:SS when mix duration reaches one hour', () => {
    const text = formatTracklistTimestamps(
      [
        { startSec: -2, artist: 'Intro', title: 'Opening' },
        { startSec: 3665, artist: 'Closer', title: 'Finale' }
      ],
      3700
    )
    expect(text).toBe(['0:00:00 Intro - Opening', '1:01:05 Closer - Finale'].join('\n'))
  })

  it('returns empty string for empty tracklists', () => {
    expect(formatTracklistTimestamps([])).toBe('')
  })
})
