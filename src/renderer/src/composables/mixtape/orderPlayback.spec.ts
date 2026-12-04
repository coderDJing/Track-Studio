import { describe, expect, it } from 'vitest'
import { buildOrderPlaybackCues, orderTrackAt, scheduledSongSpans } from './orderPlayback'

const song = (id: string, start: number, end: number) => ({ id, start, end })
describe('current song in a running mix', () => {
  it('combines scheduled loop sections without treating samples or echo taps as song rows', () => {
    const entry = { trackId: 'b', startSec: 14, duration: 3, localStartSec: 4 }
    const spans = scheduledSongSpans([
      { entry: { ...entry, startSec: 17, localStartSec: 7 } },
      { entry },
      { entry: { ...entry, trackId: 'sample', sampleClip: true } },
      { entry: { ...entry, trackId: 'echo', echoTap: { sourceId: 'b', level: 0.5 } } }
    ])
    expect([...spans.values()]).toEqual([{ id: 'b', start: 10, end: 20 }])
  })
  it('changes at the overlap midpoint, handles touching clips, gaps and reverse seeks', () => {
    const cues = buildOrderPlaybackCues([
      song('a', 2, 10),
      song('b', 6, 14),
      song('c', 14, 16),
      song('d', 20, 24)
    ])
    expect([0, 2, 7.999, 8, 14, 16, 21, 24, 6].map((t) => orderTrackAt(cues, t))).toEqual([
      null,
      'a',
      'a',
      'b',
      'c',
      null,
      'd',
      null,
      'a'
    ])
  })
  it('handles four overlapping lanes and returns to the longer track after a nested clip', () => {
    const cues = buildOrderPlaybackCues([
      song('a', 0, 40),
      song('b', 2, 12),
      song('c', 6, 13),
      song('d', 8, 24)
    ])
    expect(
      [0, 6.99, 7, 8.9, 9, 10.5, 13, 23.9, 24, 39, 40].map((t) => orderTrackAt(cues, t))
    ).toEqual(['a', 'a', 'b', 'b', 'c', 'd', 'd', 'd', 'a', 'a', null])
  })
  it('breaks simultaneous starts in timeline order and skips clips without a valid duration', () => {
    const cues = buildOrderPlaybackCues([
      song('a', 0, 8),
      song('b', 0, 8),
      song('c', 2, NaN),
      song('d', 3, 3)
    ])
    expect(cues).toEqual([
      { at: 0, id: 'a' },
      { at: 4, id: 'b' },
      { at: 8, id: null }
    ])
  })
})
