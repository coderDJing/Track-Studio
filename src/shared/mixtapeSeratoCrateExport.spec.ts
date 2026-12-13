import { describe, expect, it } from 'vitest'
import {
  buildM3u8SetPlaylist,
  buildSeratoCrateBuffer,
  formatSeratoCratePath
} from './mixtapeSeratoCrateExport'

function decodeUtf16Be(buf: Buffer): string {
  let out = ''
  for (let i = 0; i + 1 < buf.length; i += 2) {
    out += String.fromCharCode((buf[i] << 8) | buf[i + 1])
  }
  return out
}

describe('mixtapeSeratoCrateExport', () => {
  it('formats Windows and POSIX paths into Serato drive-relative POSIX paths', () => {
    expect(formatSeratoCratePath('D:\\Music\\Club Set\\Track 01.flac')).toBe(
      'Music/Club Set/Track 01.flac'
    )
    expect(formatSeratoCratePath('/Users/dj/Music/Track.mp3')).toBe('Users/dj/Music/Track.mp3')
  })

  it('encodes valid Serato Crate binary TLV frames', () => {
    const buf = buildSeratoCrateBuffer([
      { filePath: 'D:\\Audio\\Opener.wav' },
      { filePath: 'D:\\Audio\\Closer.mp3' }
    ])
    expect(buf.subarray(0, 4).toString('ascii')).toBe('vrsn')
    const vrsnLen = buf.readUInt32BE(4)
    expect(decodeUtf16Be(buf.subarray(8, 8 + vrsnLen))).toBe('1.0/Serato ScratchLive Crate')

    const otrkOffset = 8 + vrsnLen
    expect(buf.subarray(otrkOffset, otrkOffset + 4).toString('ascii')).toBe('otrk')
    const ptrkOffset = otrkOffset + 8
    expect(buf.subarray(ptrkOffset, ptrkOffset + 4).toString('ascii')).toBe('ptrk')
    const ptrkLen = buf.readUInt32BE(ptrkOffset + 4)
    expect(decodeUtf16Be(buf.subarray(ptrkOffset + 8, ptrkOffset + 8 + ptrkLen))).toBe(
      'Audio/Opener.wav'
    )
  })

  it('builds valid M3U8 playlist with EXTINF and FRKB mix cue comments', () => {
    const m3u8 = buildM3u8SetPlaylist({
      playlistName: 'Peak Hour Set',
      tracks: [
        {
          id: 't1',
          title: 'Opener',
          artist: 'Artist A',
          filePath: 'D:\\Audio\\Opener.wav',
          durationSec: 210,
          bpm: 126,
          mixOutSec: 180,
          mixOutEndSec: 196
        },
        {
          id: 't2',
          title: 'Closer',
          artist: 'Artist B',
          filePath: 'D:\\Audio\\Closer.mp3',
          durationSec: 240,
          bpm: 128,
          mixInSec: 16
        }
      ]
    })
    expect(m3u8).toContain('#EXTM3U')
    expect(m3u8).toContain('#PLAYLIST:Peak Hour Set')
    expect(m3u8).toContain('#EXTINF:210,Artist A - Opener')
    expect(m3u8).toContain('#EXT-X-FRKB-CUE:MIX-OUT=180.000;OUT-END=196.000')
    expect(m3u8).toContain('#EXT-X-FRKB-CUE:MIX-IN=16.000')
    expect(m3u8).toContain('D:\\Audio\\Closer.mp3')
  })
})
