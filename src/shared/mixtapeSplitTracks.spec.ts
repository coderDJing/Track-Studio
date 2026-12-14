import { describe, expect, it } from 'vitest'
import { planMixtapeSplitTrackSlices } from './mixtapeSplitTracks'

describe('mixtapeSplitTracks', () => {
  it('plans contiguous sample-accurate slices with sanitized filenames and track metadata', () => {
    const slices = planMixtapeSplitTrackSlices({
      chapters: [
        { entrySec: 0, title: 'Opener: "Live"', artist: 'Artist A' },
        { entrySec: 120, title: 'Peak / Anthem', artist: 'Artist B' },
        { entrySec: 260, title: 'Closer', artist: '' }
      ],
      sampleRate: 44100,
      totalFrames: 400 * 44100,
      format: 'flac',
      album: 'Club Night'
    })
    expect(slices).toHaveLength(3)
    expect(slices[0]).toEqual({
      index: 1,
      total: 3,
      startSample: 0,
      endSample: 120 * 44100,
      title: 'Opener: "Live"',
      artist: 'Artist A',
      album: 'Club Night',
      fileName: '01 - Artist A - Opener Live.flac'
    })
    // Contiguous boundaries: zero gap, zero overlap
    expect(slices[1].startSample).toBe(slices[0].endSample)
    expect(slices[2].startSample).toBe(slices[1].endSample)
    expect(slices[2].endSample).toBe(400 * 44100)
    expect(slices[1].fileName).toBe('02 - Artist B - Peak Anthem.flac')
    expect(slices[2].fileName).toBe('03 - Closer.flac')
  })

  it('returns empty array for single-track mixes or omitted entries', () => {
    expect(
      planMixtapeSplitTrackSlices({
        chapters: [{ entrySec: 0, title: 'Only One' }],
        sampleRate: 44100,
        totalFrames: 180 * 44100,
        format: 'wav',
        album: 'Solo'
      })
    ).toEqual([])
  })
})
