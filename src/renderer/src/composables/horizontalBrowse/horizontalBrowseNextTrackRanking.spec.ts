import { describe, expect, it } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { createSongBeatGridMapV2FromClips } from '@shared/songBeatGridMapV2'
import { collectNextTrackMatches, rankNextTrackMatches } from './horizontalBrowseNextTrackRanking'

const track = (name: string, props: Partial<ISongInfo> = {}): ISongInfo => ({
  filePath: `/music/${name}.mp3`,
  fileName: `${name}.mp3`,
  fileFormat: 'mp3',
  cover: null,
  title: name,
  artist: undefined,
  album: undefined,
  duration: '05:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  key: '8A',
  bpm: 128,
  ...props
})

const collect = (reference: ISongInfo, songs: ISongInfo[]) =>
  collectNextTrackMatches({ reference, songs, playbackRate: 1, currentSec: 0 })

describe('next-track recommendation ranking', () => {
  it('includes exact speed limits in either direction and preserves the default range', () => {
    const song = track('candidate', { bpm: 100 })
    for (const range of [3, 6, 10] as const) {
      for (const sign of [-1, 1]) {
        const input = { songs: [song], playbackRate: 1, currentSec: 0, speedRange: range }
        const bpm = 100 + sign * range
        expect(
          collectNextTrackMatches({ ...input, reference: track('ref', { bpm }) })
        ).toHaveLength(1)
        expect(
          collectNextTrackMatches({
            ...input,
            reference: track('ref', { bpm: bpm + sign * 0.001 })
          })
        ).toHaveLength(0)
      }
    }
    expect(collect(track('ref', { bpm: 107 }), [song])).toHaveLength(0)
  })

  it('only recommends the playable local version of a QQ track', () => {
    const local = track('local')
    const rows = [
      'qqmusic-track:liked/00123456789abc',
      'frkb-preview://qqmusic/preview-ticket',
      'qqmusic-pending:liked:00123456789abc'
    ].map((filePath) => track('online', { filePath }))
    expect(collect(track('reference'), [...rows, local]).map((match) => match.song)).toEqual([
      local
    ])
  })
  it('keeps playable compatible rows and recognizes double time', () => {
    const ref = track('reference')
    const half = track('half', { bpm: 64, key: '9A' })
    const matches = collect(ref, [
      ref,
      track('missing', { fileMissing: true }),
      track('bad key', { key: '2B' }),
      track('bad tempo', { bpm: 113 }),
      half,
      half
    ])
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({
      song: half,
      tempoMultiplier: 2,
      speedChange: 0,
      keyMatch: 'compatible'
    })
  })

  it('keeps candidates without advanced data and reorders by the requested energy change', () => {
    const matches = collect(track('reference', { energyScore: 65 }), [
      track('steady', { energyScore: 65 }),
      track('higher', { energyScore: 77 }),
      track('lower', { energyScore: 53 }),
      track('unknown')
    ])
    expect(rankNextTrackMatches(matches, 'steady')[0].song.title).toBe('steady')
    expect(rankNextTrackMatches(matches, 'raise')[0].song.title).toBe('higher')
    expect(rankNextTrackMatches(matches, 'lower')[0].song.title).toBe('lower')
    expect(matches.find((match) => match.song.title === 'unknown')?.energyDifference).toBeNull()
  })

  it('uses the reference playhead segment and rate and detects changes during the incoming window', () => {
    const reference = track('reference', {
      bpm: 115,
      beatGridMap: createSongBeatGridMapV2FromClips(
        [
          { startSec: 0, anchorSec: 0, bpm: 115, downbeatBeatOffset: 0 },
          { startSec: 60, anchorSec: 60, bpm: 125, downbeatBeatOffset: 0 }
        ],
        'manual'
      )!
    })
    const dynamic = track('dynamic', {
      beatGridMap: createSongBeatGridMapV2FromClips(
        [
          { startSec: 0, anchorSec: 0, bpm: 128, downbeatBeatOffset: 0 },
          { startSec: 10, anchorSec: 10, bpm: 131, downbeatBeatOffset: 0 }
        ],
        'manual'
      )!
    })
    const matches = collectNextTrackMatches({
      reference,
      songs: [dynamic, track('fixed')],
      playbackRate: 128 / 125,
      currentSec: 70
    })
    expect(matches[0]).toMatchObject({ speedChange: 0, tempoVaries: true })
    expect(rankNextTrackMatches(matches, 'steady')[0].song.title).toBe('fixed')
  })
})
