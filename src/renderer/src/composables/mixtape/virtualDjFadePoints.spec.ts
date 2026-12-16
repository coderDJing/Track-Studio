import { afterEach, expect, it } from 'vitest'
import { collectVirtualDjFadeRows, parseFadeTime, stepFadeTimeText } from './virtualDjFadePoints'
import { resetMixtapeGlobalTempoState } from './mixtapeGlobalTempoState'
import type { MixtapeTrack } from './types'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
const track: MixtapeTrack = {
  id: 't',
  mixOrder: 1,
  title: 'Song',
  artist: '',
  duration: '01:00',
  filePath: '/song.mp3',
  originPath: '',
  startSec: 200,
  bpm: 60,
  originalBpm: 120,
  gridBaseBpm: 120
}
afterEach(() => resetMixtapeGlobalTempoState())
it('converts muted edges from stretched base time to original seconds even with a loop', () => {
  const rows = collectVirtualDjFadeRows(
    [
      {
        ...track,
        loopSegments: [{ startSec: 4, endSec: 8, repeatCount: 4 }],
        volumeMuteSegments: [
          { startSec: 0, endSec: 6 },
          { startSec: 110, endSec: 120 }
        ]
      }
    ],
    [],
    () => 60
  )
  expect(rows[0].fadeStart).toBeCloseTo(3, 3)
  expect(rows[0].fadeEnd).toBeCloseTo(55, 3)
})
it('uses named cues in their own time basis and leaves ambiguous and unset cues blank', () => {
  const song = {
    ...track,
    timeBasisOffsetMs: 100,
    hotCues: [{ slot: 1, sec: 2, label: 'MIX-IN', source: 'rekordbox' }],
    memoryCues: [{ sec: 32, comment: 'Mix Out' }]
  }
  expect(collectVirtualDjFadeRows([song], [], () => 60)[0]).toMatchObject({
    fadeStart: 2,
    fadeEnd: 31.9
  })
  expect(
    collectVirtualDjFadeRows(
      [{ ...song, hotCues: [...song.hotCues, { slot: 2, sec: 7, label: 'mix in' }] }],
      [],
      () => 60
    )[0].fadeStart
  ).toBeUndefined()
  expect(collectVirtualDjFadeRows([track], [], () => 60)[0].fadeEnd).toBeUndefined()
})
it('uses the first and last arranged piece of each occurrence in file time, independent of a timeline move', () => {
  const clip: MixtapeSampleClip = {
    id: '1',
    trackId: '',
    kind: 'full',
    gainDb: 0,
    sourceStartSec: 2,
    sourceEndSec: 4,
    startSec: 70,
    externalSource: {
      filePath: '/a.wav',
      durationSec: 20,
      label: 'A',
      chapter: { occurrence: 'x', artist: '' },
      warp: [
        { local: 0, source: 0 },
        { local: 20, source: 10 }
      ]
    }
  }
  const end = { ...clip, id: '2', startSec: 72, sourceStartSec: 8, sourceEndSec: 18 }
  const other = {
    ...clip,
    id: '3',
    externalSource: { ...clip.externalSource!, chapter: { occurrence: 'y', artist: '' } }
  }
  const rows = collectVirtualDjFadeRows(
    [],
    [end, other, clip, { ...clip, externalSource: { filePath: '/fx.wav', durationSec: 20 } }],
    () => 0
  )
  expect(rows).toHaveLength(2)
  expect(rows.find((r) => r.id === 'clip:x')).toMatchObject({ fadeStart: 1, fadeEnd: 9 })
  expect(rows.find((r) => r.id === 'clip:y')).toMatchObject({ fadeStart: 1, fadeEnd: 2 })
})
it('accepts a blank, seconds or a timecode; rejects negative and malformed times', () => {
  expect(['', '72.5', '1:12.500', '1:02:03'].map(parseFadeTime)).toEqual([
    undefined,
    72.5,
    72.5,
    3723
  ])
  for (const value of ['-1', '1:72', '1:60:00', 'n/a']) expect(parseFadeTime(value)).toBeNaN()
})

it('keeps DJ.Studio beat-derived cues in source audio seconds with a decoder offset', () => {
  const song = {
    ...track,
    timeBasisOffsetMs: 120,
    memoryCues: [{ sec: 8.25, comment: 'Mix In', source: 'djstudio' }]
  }
  expect(collectVirtualDjFadeRows([song], [], () => 60)[0].fadeStart).toBeCloseTo(8.25)
})

it('steps VirtualDJ fade timestamps cleanly within [0, duration] and formats hot cue timecodes', () => {
  expect(stepFadeTimeText('1:12.500', undefined, 120, 1)).toBe('1:13.500')
  expect(stepFadeTimeText('1:12.500', undefined, 120, -0.1)).toBe('1:12.400')
  expect(stepFadeTimeText('', 10, 60, 1)).toBe('0:11.000')
  expect(stepFadeTimeText('0:00.000', 0, 60, -1)).toBeNull()
  expect(stepFadeTimeText('0:59.500', undefined, 60, 2)).toBe('1:00.000')
})
