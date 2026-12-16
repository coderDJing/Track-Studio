import { describe, expect, it } from 'vitest'
import { buildEngineDjSetSongs, buildEngineDjSetTrackCues } from './mixtapeEngineSetExport'

describe('mixtapeEngineSetExport', () => {
  it('injects MIX-IN, MIX-OUT, and OUT-END pads into free higher slots while preserving user pads', () => {
    const { hotCues, memoryCues } = buildEngineDjSetTrackCues({
      id: 't1',
      title: 'Solaris',
      filePath: 'D:/Music/Solaris.flac',
      durationSec: 245,
      bpm: 126,
      hotCues: [{ slot: 0, sec: 15.2, label: 'Drop', color: '#00aaff' }],
      mixInSec: 4,
      mixOutSec: 196,
      mixOutEndSec: 212
    })

    expect(hotCues.map((c) => ({ slot: c.slot, label: c.label, sec: c.sec }))).toEqual([
      { slot: 0, label: 'Drop', sec: 15.2 },
      { slot: 5, label: 'MIX-IN', sec: 4 },
      { slot: 6, label: 'MIX-OUT', sec: 196 },
      { slot: 7, label: 'OUT-END', sec: 212 }
    ])
    expect(memoryCues).toEqual([{ sec: 4, comment: 'MIX-IN', color: '#28e214' }])
  })

  it('caps extra memory cues and avoids overflowing Engine DJ 8-pad limit', () => {
    const fullPads = Array.from({ length: 7 }, (_, i) => ({
      slot: i,
      sec: i * 10,
      label: `Cue ${i + 1}`
    }))
    const { hotCues, memoryCues } = buildEngineDjSetTrackCues({
      id: 't2',
      title: 'Full Pads',
      filePath: 'D:/Music/FullPads.mp3',
      durationSec: 180,
      bpm: 128,
      hotCues: fullPads,
      memoryCues: [{ sec: 1 }, { sec: 2 }, { sec: 3 }],
      mixInSec: 8,
      mixOutSec: 150
    })

    // 7 user pads + 1 MIX-IN pad = 8 pads total; extra memory cues beyond Main Cue are capped to 0
    expect(hotCues).toHaveLength(8)
    expect(hotCues.find((c) => c.slot === 7)?.label).toBe('MIX-IN')
    expect(memoryCues).toEqual([{ sec: 1 }])
  })

  it('builds ordered ISongInfo items for Engine DJ playlist write', () => {
    const songs = buildEngineDjSetSongs([
      {
        id: 'a',
        title: 'Intro Track',
        artist: 'DJ One',
        filePath: 'D:/Music/Intro.wav',
        durationSec: 195,
        bpm: 124,
        key: '8A',
        mixOutSec: 160
      }
    ])
    expect(songs).toHaveLength(1)
    expect(songs[0]).toMatchObject({
      fileName: 'Intro.wav',
      fileFormat: 'WAV',
      duration: '03:15',
      bpm: 124,
      key: '8A',
      playlistTrackNumber: 1
    })
    expect(songs[0].hotCues?.some((c) => c.label === 'MIX-OUT')).toBe(true)
  })
})
