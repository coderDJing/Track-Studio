import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { planInsertTime, insertClockTime } from './studioInsertTime'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { reverseArrangementChange } from './arrangementMove'
import { planTrackCut } from './useStudioTrackEdits'
import { createTimelineTransportAudioDataModule } from './timelineTransportAudioData'
import { resolveEntryPlaybackOffsetSourceSec } from './timelineTransportPositionMapping'
import type { MixtapeTrack } from './types'

vi.mock('@renderer/pages/modules/songPlayer/webAudioPlayer', () => ({
  canPlayHtmlAudio: () => true
}))

const track = (id: string, startSec: number): MixtapeTrack => ({
  id,
  title: id,
  artist: '',
  filePath: id + '.wav',
  originPath: '',
  mixOrder: 1,
  startSec,
  bpm: 120,
  originalBpm: 120,
  duration: '02:00',
  durationSec: 120
})
const sourceDuration = () => 120
const duration = (track: MixtapeTrack) =>
  buildTrackRuntimeTempoSnapshot({ track, sourceDurationSec: 120 }).durationSec
const input = (tracks: MixtapeTrack[], at = 4, length = 4, clips: MixtapeSampleClip[] = []) => ({
  rows: tracks.map((track, n) => ({
    track,
    startSec: track.startSec ?? 0,
    laneIndex: n % 2,
    startX: 0,
    width: 512
  })),
  clips,
  raw: clips,
  lanes: new Map<string, number>(),
  sourceDuration,
  duration,
  at,
  length
})
const gap = { startSec: 4, endSec: 4, pass: 0, gapSec: 4, gapAtSec: 4 }
const clip: MixtapeSampleClip = {
  id: 'one',
  trackId: 'a',
  kind: 'full',
  sourceStartSec: 12,
  sourceEndSec: 20,
  startSec: 2,
  laneIndex: 1,
  followOffsetSec: 2,
  gainDb: -3,
  volumePoints: [{ sec: 14, db: -6 }]
}
it('splits overlapping decks and linked samples and shifts the tail only once', () => {
  const a = track('a', 0),
    b = track('b', 2),
    c = track('c', 40)
  a.mixOutSec = 20
  a.instrumentalRanges = [{ startSec: 9, endSec: 11 }]
  const plan = planInsertTime(
    input([a, b, c], 4, 4, [clip, { ...clip, id: 'two', trackId: 'c', startSec: 42 }])
  )
  if (typeof plan === 'string') throw Error(plan)
  expect(plan.timeCuts?.[0].after).toMatchObject({
    cuts: [gap],
    mixOutSec: 24,
    ranges: { instrumentalRanges: [{ startSec: 13, endSec: 15 }] }
  })
  expect(plan.timeCuts?.[1].after.cuts).toMatchObject([{ startSec: 2, pass: 0, gapSec: 4 }])
  expect(plan.positions).toEqual([{ id: 'c', before: 40, after: 44 }])
  expect(plan.samples.map((p) => p.after)).toMatchObject([
    { startSec: 2, sourceStartSec: 12, sourceEndSec: 14 },
    {
      startSec: 8,
      sourceStartSec: 14,
      sourceEndSec: 20,
      followOffsetSec: 8,
      volumePoints: clip.volumePoints
    },
    { startSec: 46, followOffsetSec: 2 }
  ])
  expect(reverseArrangementChange(reverseArrangementChange(plan))).toEqual(plan)
})
it('holds effect automation in the gap and moves later blocks by the inserted beats', () => {
  const a = track('a', 0)
  a.studioTrackBlocks = [
    {
      id: 'sweep',
      effect: 'filter',
      startBeat: 0,
      endBeat: 16,
      curve: [
        { at: 0, amount: 0 },
        { at: 1, amount: 1 }
      ]
    },
    { id: 'later', effect: 'echo', startBeat: 20, endBeat: 24 }
  ]
  const plan = planInsertTime(input([a]))
  if (typeof plan === 'string') throw Error(plan)
  const edit = plan.timeCuts![0]
  expect(edit.before.blocks).toEqual(a.studioTrackBlocks)
  expect(edit.after.blocks?.[0].curve).toEqual([
    { at: 0, amount: 0 },
    { at: 1 / 3, amount: 0.5 },
    { at: 2 / 3, amount: 0.5 },
    { at: 1, amount: 1 }
  ])
  expect(edit.after.blocks?.[1]).toMatchObject({ startBeat: 28, endBeat: 32 })
})
it('preserves locked starts, fades and the exact loop pass', () => {
  const a = track('a', 0),
    b = track('b', 8)
  a.positionLockIds = b.positionLockIds = ['pair']
  expect(planInsertTime(input([a, b]))).toBe('locked')
  expect(planInsertTime(input([a], 4, 4, [{ ...clip, fadeInSec: 3 }]))).toBe('sampleEdge')
  a.loopSegments = [{ startSec: 2, endSec: 6, repeatCount: 2 }]
  const plan = planInsertTime(input([a], 8))
  if (typeof plan === 'string') throw Error(plan)
  expect(plan.timeCuts?.[0].after.cuts).toEqual([{ ...gap, pass: 1, gapAtSec: 8 }])
})
it('can extend a gap and remove part or all of its silence without cutting any audio', () => {
  const a = { ...track('a', 0), studioCuts: [gap] }
  const plan = planInsertTime(input([a], 6, 2))
  if (typeof plan === 'string') throw Error(plan)
  expect(plan.timeCuts?.[0].after.cuts).toEqual([{ ...gap, gapSec: 6 }])
  const runtime = buildTrackRuntimeTempoSnapshot({ track: a, sourceDurationSec: 120 })
  expect(planTrackCut(runtime, 5, 6)).toEqual([{ ...gap, gapSec: 3 }])
  expect(planTrackCut(runtime, 4, 8)).toEqual([])
  expect(planTrackCut(runtime, 3, 9)).toEqual([{ startSec: 3, endSec: 5, pass: 0 }])
})
it('preserves original musical time through a tempo ramp on either side', () => {
  const clock = {
    bpmEnvelope: [
      { sec: 0, bpm: 100 },
      { sec: 120, bpm: 148 }
    ],
    bpmEnvelopeDurationSec: 120
  }
  const after = insertClockTime(clock, 30, 6)
  expect(after.bpmEnvelope.map((p) => p.sec)).toEqual([0, 30, 36, 126])
  const a = track('a', 0)
  const old = buildTrackRuntimeTempoSnapshot({
    track: a,
    sourceDurationSec: 120,
    previewClock: clock
  })
  const sec = old.timeMap.mapLocalToSource(30)
  a.studioCuts = [{ ...gap, startSec: sec, endSec: sec, gapSec: 6, gapAtSec: 30 }]
  const next = buildTrackRuntimeTempoSnapshot({
    track: a,
    sourceDurationSec: 120,
    previewClock: after
  })
  expect(next.durationSec).toBeCloseTo(old.durationSec + 6, 3)
  expect(next.timeMap.mapLocalToSource(46)).toBeCloseTo(old.timeMap.mapLocalToSource(40), 3)
})
function transport(song: MixtapeTrack, samples: MixtapeSampleClip[] = []) {
  return createTimelineTransportAudioDataModule({
    tracks: ref([song]),
    sampleClips: ref(samples),
    playheadSec: ref(0),
    normalizedRenderZoom: ref(1),
    timelineLayout: ref({ totalWidth: 800 }),
    resolveRenderPxPerSec: () => 10,
    buildSequentialLayoutForZoom: () => ({ layout: input([song]).rows }),
    resolveTimelineSecByX: (x) => x / 10,
    resolveTrackSourceDurationSeconds: sourceDuration,
    resolveTrackTempoRatio: () => 1,
    resolveTrackFirstBeatSeconds: () => 0,
    resolveTrackDurationSeconds: duration,
    resolveTrackStartSec: (t) => t.startSec ?? 0,
    resolveTrackMixEnvelope: () => [],
    resolveMixEnvelopeParams: () => ['volume'],
    resolveEntryEnvelopeValue: () => 1,
    resolveStemIdsForMode: () => [],
    resolveTrackStemFilePath: () => '',
    isStemMixMode: () => false,
    normalizeMixtapeStemStatus: () => 'idle',
    ensureTransportAudioContext: () => {
      throw Error('unexpected decode')
    },
    transportPreloading: ref(false),
    transportPreloadDone: ref(0),
    transportPreloadTotal: ref(0),
    transportPreloadFailed: ref(0)
  })
}
it('preserves the silent window in subsequent copies to sample lanes', () => {
  const sample = { ...clip, sourceCuts: [gap], sourceStartSec: 2, sourceEndSec: 10, startSec: 40 }
  const player = transport({ ...track('a', 0), studioCuts: [gap] }, [sample])
  const entries = player.buildTransportPlaybackEntries().entries.filter((e) => e.sampleClip)
  expect(entries.map((e) => [e.startSec, e.duration, e.sourceOffsetSec])).toEqual([
    [40, 2, 2],
    [46, 2, 4]
  ])
})
it('schedules no audio nodes in the inserted space for live playback and WAV export', () => {
  const player = transport({ ...track('a', 0), studioCuts: [gap] })
  for (const { entries } of [
    player.buildTransportPlaybackEntries(),
    player.buildTransportEntries()
  ]) {
    expect(entries.map((e) => [e.startSec, e.duration, e.sourceOffsetSec])).toEqual([
      [0, 4, 0],
      [8, 116, 4]
    ])
    expect(resolveEntryPlaybackOffsetSourceSec(entries[1], 2)).toBeCloseTo(6)
  }
})
