import { describe, expect, it } from 'vitest'
import { buildSetReportCsv } from './mixtapeSetReportCsv'

describe('mixtapeSetReportCsv', () => {
  it('builds UTF-8 BOM CSV with escaped titles, clocks, gain, and overlap', () => {
    const csv = buildSetReportCsv({
      title: 'Radio Set',
      tracks: [
        {
          order: 1,
          startSec: 0,
          title: 'Intro, "Live" Edit',
          artist: 'Artist A',
          durationSec: 205,
          bpm: 124,
          key: '8A',
          gainDb: 1.5,
          filePath: 'D:\\Music\\Intro.wav'
        },
        {
          order: 2,
          startSec: 189,
          title: 'Peak Anthem',
          artist: 'Artist B',
          durationSec: 240,
          bpm: 128,
          key: '9A',
          gainDb: -2.0,
          overlapSec: 16,
          filePath: 'D:\\Music\\Peak.flac'
        }
      ]
    })
    expect(
      csv.startsWith('\uFEFF#,Start,Title,Artist,Duration,BPM,Key,Gain (dB),Overlap (s),File')
    ).toBe(true)
    expect(csv).toContain(
      '1,00:00,"Intro, ""Live"" Edit",Artist A,03:25,124,8A,+1.5,,D:\\Music\\Intro.wav'
    )
    expect(csv).toContain(
      '2,03:09,Peak Anthem,Artist B,04:00,128,9A,-2.0,16.0,D:\\Music\\Peak.flac'
    )
  })
})
