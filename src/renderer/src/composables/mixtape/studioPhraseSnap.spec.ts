import { expect, it } from 'vitest'
import { createPhraseSnap } from './studioPhraseSnap'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { normalizeSongStructureAnalysis } from '@shared/songStructure'

function track(id: string, startSec: number) {
  const track = parseSnapshot(
    {
      id,
      filePath: id + '.wav',
      infoJson: JSON.stringify({ durationSec: 120, originalBpm: 120, bpm: 120, startSec })
    },
    0,
    ''
  )
  track.studioSongStructure = normalizeSongStructureAnalysis({
    formatVersion: 2,
    algorithmVersion: 32,
    source: 'algorithmic',
    durationSec: 120,
    beatGridSignature: 'test',
    sections: [
      ['intro', 0, 16],
      ['drop', 16, 96],
      ['outro', 96, 120]
    ].map(([kind, startSec, endSec], i) => ({
      kind,
      startSec,
      endSec,
      startDownbeatOrdinal: i * 8,
      endDownbeatOrdinal: i * 8 + 8
    }))
  })
  return track
}
it('aligns the two phrase boundaries within the screen tolerance and ignores moving or same-lane partners', () => {
  const tracks = [track('a', 0), track('b', 94)]
  const timings = tracks.map((t, i) => ({
    id: t.id,
    startSec: t.startSec!,
    endSec: t.startSec! + 120,
    laneIndex: i
  }))
  const snap = createPhraseSnap(tracks, timings, 'b', () => 120)!
  expect(snap(95.4, 1, new Set(), 10)).toEqual({
    start: 96,
    guide: { time: 96, from: 'OUTRO', to: 'INTRO' }
  })
  expect(snap(93, 1, new Set(), 10)).toBeUndefined()
  expect(snap(95.4, 0, new Set(), 10)).toBeUndefined()
  expect(snap(95.4, 1, new Set(['a']), 10)).toBeUndefined()
  tracks[1].studioSongStructure = undefined
  expect(createPhraseSnap(tracks, timings, 'b', () => 120)).toBeUndefined()
})
