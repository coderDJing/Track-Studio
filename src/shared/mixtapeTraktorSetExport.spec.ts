import { describe, expect, it } from 'vitest'
import { buildTraktorSetNml, formatTraktorLocation } from './mixtapeTraktorSetExport'

describe('mixtapeTraktorSetExport', () => {
  it('formats Windows and POSIX paths into Traktor NML location segments', () => {
    expect(formatTraktorLocation('D:\\Music\\Club Set\\Track 01.flac')).toEqual({
      volume: 'D:',
      dir: '/:Music/:Club Set/:',
      file: 'Track 01.flac'
    })
    expect(formatTraktorLocation('/Users/dj/Music/Track.mp3')).toEqual({
      volume: '',
      dir: '/:Users/:dj/:Music/:',
      file: 'Track.mp3'
    })
  })

  it('builds valid Traktor NML with AutoGrid, MIX-IN, MIX-OUT, and OUT-END cues', () => {
    const nml = buildTraktorSetNml({
      playlistName: 'Club & Peak Set',
      tracks: [
        {
          id: 't1',
          title: 'Opener',
          artist: 'Artist A',
          filePath: 'D:\\Audio\\Opener.wav',
          durationSec: 210,
          bpm: 126,
          firstBeatSec: 0.25,
          key: '8A',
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
          firstBeatSec: 0,
          key: '9A',
          mixInSec: 16
        }
      ]
    })
    expect(nml).toContain('<NML VERSION="19">')
    expect(nml).toContain('<COLLECTION ENTRIES="2">')
    expect(nml).toContain('NAME="Club &amp; Peak Set"')
    expect(nml).toContain('DIR="/:Audio/:" FILE="Opener.wav" VOLUME="D:"')
    expect(nml).toContain('NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="250.000000"')
    expect(nml).toContain('NAME="MIX-OUT" DISPL_ORDER="0" TYPE="0" START="180000.000000"')
    expect(nml).toContain('NAME="OUT-END" DISPL_ORDER="0" TYPE="3" START="196000.000000"')
    expect(nml).toContain('NAME="MIX-IN" DISPL_ORDER="0" TYPE="0" START="16000.000000"')
    expect(nml).toContain('KEY="D:/:Audio/:Opener.wav"')
  })
})
