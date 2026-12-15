import { describe, expect, it } from 'vitest'
import { buildRekordboxSetXml, formatRekordboxLocationUri } from './mixtapeRekordboxSetExport'

describe('mixtapeRekordboxSetExport', () => {
  it('formats Windows and POSIX paths as Rekordbox file://localhost URIs', () => {
    expect(formatRekordboxLocationUri('D:\\Club Music\\My Track #1.wav')).toBe(
      'file://localhost/D:/Club%20Music/My%20Track%20%231.wav'
    )
    expect(formatRekordboxLocationUri('/Users/dj/Music/Set 1.flac')).toBe(
      'file://localhost/Users/dj/Music/Set%201.flac'
    )
    expect(formatRekordboxLocationUri("D:\\Sets\\Don't Stop! (Original Mix).mp3")).toBe(
      'file://localhost/D:/Sets/Don%27t%20Stop%21%20%28Original%20Mix%29.mp3'
    )
  })

  it('builds valid Rekordbox DJ_PLAYLISTS XML with MIX-IN, MIX-OUT, and OUT-END cues', () => {
    const xml = buildRekordboxSetXml({
      playlistName: 'Peak Hour & Warmup',
      tracks: [
        {
          id: 't1',
          title: 'Opener "A"',
          artist: 'DJ One',
          filePath: 'D:\\Sets\\Opener.wav',
          durationSec: 240,
          bpm: 124,
          firstBeatSec: 0.125,
          key: '8A',
          mixOutSec: 210.5,
          mixOutEndSec: 226.5
        },
        {
          id: 't2',
          title: 'Followup B',
          artist: 'DJ Two',
          filePath: 'D:\\Sets\\Followup.flac',
          durationSec: 220,
          bpm: 126,
          key: '9A',
          mixInSec: 16.0
        }
      ]
    })

    expect(xml).toContain('<DJ_PLAYLISTS Version="1.0.0">')
    expect(xml).toContain('<COLLECTION Entries="2">')
    expect(xml).toContain('Name="Opener &quot;A&quot;"')
    expect(xml).toContain('Tonality="8A"')
    expect(xml).toContain('<TEMPO Inizio="0.125" Bpm="124.00" Metro="4/4" Battito="1" />')
    expect(xml).toContain(
      '<POSITION_MARK Name="MIX-OUT" Type="0" Start="210.500" Num="1" Red="230" Green="40" Blue="40" />'
    )
    expect(xml).toContain('<POSITION_MARK Name="OUT-END" Type="0" Start="226.500" Num="-1" />')
    expect(xml).toContain(
      '<POSITION_MARK Name="MIX-IN" Type="0" Start="16.000" Num="0" Red="40" Green="226" Blue="20" />'
    )
    expect(xml).toContain('<NODE Name="Peak Hour &amp; Warmup" Type="1" KeyType="0" Entries="2">')
    expect(xml).toContain('<TRACK Key="1" />')
    expect(xml).toContain('<TRACK Key="2" />')
  })
})
