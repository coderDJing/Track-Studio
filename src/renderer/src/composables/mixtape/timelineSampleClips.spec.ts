import { describe, expect, it } from 'vitest'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
import { resolveSampleLanePlacements } from './mixtapeSamplePlacement'
import {
  projectSampleClip,
  resolveEntryStemIds,
  samplePlaybackEntries,
  sampleAudibleLength,
  sampleTimelineEnd
} from './timelineSampleClips'
import { buildTransportPlaybackSequence } from './timelineTransportPlaybackSequence'
import {
  resolveEntryPlaybackOffsetPlanSec,
  resolveEntryPlaybackOffsetSourceSec
} from './timelineTransportPositionMapping'
import type { TransportEntry } from './timelineTransportAudioData'

const track: TransportEntry = {
  trackId: 'source',
  startSec: 5,
  filePath: 'source.wav',
  bpm: 120,
  originalBpm: 120,
  tempoSnapshot: {
    signature: 'source',
    durationSec: 12,
    baseDurationSec: 12,
    sourceDurationSec: 12,
    baseBpm: 120,
    gridSourceBpm: 120,
    originalBpm: 120,
    firstBeatSourceSec: 0,
    beatSourceSec: 0.5,
    downbeatBeatOffset: 0,
    controlPoints: [
      { sec: 0, bpm: 120 },
      { sec: 12, bpm: 120 }
    ]
  },
  beatSec: 0.5,
  firstBeatSec: 0,
  downbeatBeatOffset: 0,
  masterTempo: true,
  syncAnchorSec: 5,
  sourceDuration: 12,
  sourceOffsetSec: 0,
  sourceSegmentDuration: 12,
  duration: 12,
  trackDuration: 12,
  localStartSec: 0,
  baseLocalStartSec: 0,
  tempoRatio: 1,
  mixEnvelopes: { gain: [{ sec: 0, gain: 2 }], low: [{ sec: 0, gain: 0.1 }] },
  mixEnvelopeSources: {},
  volumeMuteSegments: [{ startSec: 5, endSec: 6 }],
  audioRef: { filePath: 'source.wav', decodeMode: 'browser', audioBuffer: null },
  stemAudioById: {
    vocal: { stemId: 'vocal', filePath: 'vocal.wav', decodeMode: 'browser', audioBuffer: null },
    bass: { stemId: 'bass', filePath: 'bass.wav', decodeMode: 'browser', audioBuffer: null }
  }
}
const clip: MixtapeSampleClip = {
  id: 'example',
  trackId: 'source',
  kind: 'full',
  sourceStartSec: 4.5,
  sourceEndSec: 6.5,
  startSec: 19,
  gainDb: -6
}

describe('sample clip transport', () => {
  it('honors clip pitch independently, including a pinned unshifted copy', () => {
    const pitched = { ...track, pitchSemitones: 3 }
    expect(projectSampleClip(clip, pitched)?.pitchSemitones).toBe(3)
    for (const pitchSemitones of [0, -12, 5, 12]) {
      const copy = readMixtapeSampleClips([{ ...clip, pitchSemitones }])[0]
      expect(projectSampleClip(copy, pitched)).toMatchObject({ duration: 2, pitchSemitones })
    }
    expect(readMixtapeSampleClips([{ ...clip, pitchSemitones: -13 }])).toEqual([])
    expect(pitched.pitchSemitones).toBe(3)
  })
  it('mixes the dry EQ sample at the independent position, seek and gain', () => {
    const entry = projectSampleClip(clip, track)!
    expect(entry).toMatchObject({
      startSec: 19,
      localStartSec: 4.5,
      sourceOffsetSec: 4.5,
      duration: 2,
      audioRef: track.audioRef,
      stemAudioById: undefined,
      volumeMuteSegments: []
    })
    expect(resolveEntryPlaybackOffsetSourceSec(entry, 0.5)).toBe(5)
    expect(sampleMixEnvelopeAtSec('gain', entry.mixEnvelopes.gain, 4.5)).toBeCloseTo(0.501187)
    expect(entry.mixEnvelopes.low).toBeUndefined()
    expect(track.mixEnvelopes.low?.[0].gain).toBe(0.1)
  })

  it('keeps the selected repeat occurrence and decodes just the vocal stem', () => {
    const loop = { startSec: 2, endSec: 4, repeatCount: 1 }
    const looped = {
      ...track,
      trackDuration: 14,
      tempoSnapshot: { ...track.tempoSnapshot, durationSec: 14, loopSegments: [loop] },
      playbackSequence: buildTransportPlaybackSequence({
        baseDurationSec: 12,
        loopSegments: [loop],
        mapBaseLocalToSource: (sec) => sec
      })
    }
    const entry = projectSampleClip({ ...clip, kind: 'vocal' }, looped)!
    expect(resolveEntryStemIds(entry, ['vocal', 'bass'])).toEqual(['vocal'])
    expect(entry.stemAudioById).toEqual({ vocal: track.stemAudioById?.vocal })
    expect(entry.audioRef).toBeUndefined()
    expect(resolveEntryPlaybackOffsetPlanSec(entry, 0)).toBe(4.5)
    expect(entry.sourceOffsetSec).toBe(2.5)
    expect(resolveEntryStemIds(track, ['vocal', 'bass'])).toEqual(['vocal', 'bass'])
  })

  it('builds rhythm and instrumental samples using only their requested audio sources', () => {
    const ref = track.stemAudioById!.vocal!
    const source = {
      ...track,
      stemAudioById: {
        vocal: ref,
        bass: { ...ref, stemId: 'bass' as const },
        drums: { ...ref, stemId: 'drums' as const },
        inst: { ...ref, stemId: 'inst' as const }
      }
    }
    for (const [kind, expected] of [
      ['rhythm', ['bass', 'drums']],
      ['instrumental', ['inst', 'bass', 'drums']],
      ['inst', ['inst']],
      ['bass', ['bass']],
      ['drums', ['drums']]
    ] as const) {
      const selected = { ...clip, kind }
      expect(readMixtapeSampleClips([selected])).toEqual([selected])
      const projected = projectSampleClip(selected, source)!
      expect(resolveEntryStemIds(projected, ['vocal', 'inst', 'bass', 'drums'])).toEqual(expected)
    }
    for (const stemMode of [true, false]) {
      const pending = projectSampleClip({ ...clip, kind: 'rhythm' }, track, stemMode)!
      expect(pending.windowSource).toBe(track.filePath)
      expect(pending.audioRef).toBeUndefined()
      expect(Object.keys(pending.stemAudioById!).sort()).toEqual(['bass', 'drums'])
      expect(pending.sourceOffsetSec).toEqual(projectSampleClip(clip, track)!.sourceOffsetSec)
    }
  })

  it('restores an empty lane for older projects and extends the timeline to the clip end', () => {
    expect(readMixtapeSampleClips(undefined)).toEqual([])
    expect(readMixtapeSampleClips([clip, clip, { ...clip, id: 'bad', sourceEndSec: 3 }])).toEqual([
      clip
    ])
    const source = {
      id: 'source',
      title: 'A',
      artist: '',
      duration: '12',
      filePath: 'source.wav',
      originPath: '',
      mixOrder: 1
    }
    expect(sampleTimelineEnd([clip], [source], () => 12)).toBe(21)
    expect(sampleTimelineEnd([clip], [source], () => 5)).toBe(19.5)
    expect(sampleTimelineEnd([clip], [], () => 12)).toBe(0)
  })

  it('uses the existing lanes for legacy and explicit placements, including the folded view', () => {
    const source = {
      id: 'source',
      title: 'A',
      artist: '',
      duration: '30',
      filePath: 'source.wav',
      originPath: '',
      mixOrder: 1
    }
    const a = { track: source, startSec: 0, startX: 18, width: 300, laneIndex: 0 }
    const b = { ...a, track: { ...source, id: 'B' }, startSec: 15, laneIndex: 1 }
    const four = [[a], [b], [], []]
    expect(resolveSampleLanePlacements([clip], four, () => 30).get(clip.id)).toBe(2)
    const placed = { ...clip, laneIndex: 3 }
    expect(readMixtapeSampleClips([placed])).toEqual([placed])
    expect(resolveSampleLanePlacements([placed], four.slice(0, 2), () => 30).get(clip.id)).toBe(0)
    expect(resolveSampleLanePlacements([placed], four, () => 30).get(clip.id)).toBe(3)
    const studioClips = Array.from({ length: 10 }, (_, i) => ({ ...clip, id: 'part-' + i }))
    expect([
      ...resolveSampleLanePlacements(studioClips, four.slice(0, 2), () => 30, true).values()
    ]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    const last = { ...clip, laneIndex: 9 }
    expect(readMixtapeSampleClips([last])).toEqual([last])
    expect(resolveSampleLanePlacements([last], four.slice(0, 2), () => 30, true).get(clip.id)).toBe(
      9
    )
    const drop = { ...clip, laneIndex: 10, duckDb: 6 }
    expect(readMixtapeSampleClips([drop])).toEqual([drop])
    expect(resolveSampleLanePlacements([drop], four, () => 30, true).get(drop.id)).toBe(10)
    expect(readMixtapeSampleClips([{ ...clip, laneIndex: 11 }])).toEqual([])
    expect(readMixtapeSampleClips([{ ...drop, duckDb: 37 }])).toEqual([])
  })
})

describe('sample last-beat echo', () => {
  it.each([2, 0.125])(
    'replays just the trimmed last beat and includes both taps in the exported length (%s s clip)',
    (duration) => {
      const saved = readMixtapeSampleClips([
        { ...clip, sourceEndSec: clip.sourceStartSec + duration, lastBeatEcho: true }
      ])[0]
      const dry = projectSampleClip(saved, track)!
      const [original, first, second] = samplePlaybackEntries(saved, dry, 120)
      expect(original).toBe(dry)
      expect(first.echoTap).toEqual({ sourceId: dry.trackId, level: 0.5 })
      expect(second.echoTap?.level).toBe(0.25)
      expect(first.duration).toBe(Math.min(0.5, duration))
      expect(first.sourceOffsetSec).toBe(saved.sourceEndSec - first.duration)
      expect(second.startSec - first.startSec).toBe(0.5)
      expect(second.startSec + second.duration - clip.startSec).toBe(
        sampleAudibleLength(saved, 12, 120)
      )
      expect(samplePlaybackEntries(clip, dry, 120)).toEqual([dry])
    }
  )
})
