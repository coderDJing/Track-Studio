import {
  expandSingleSnap,
  selectionGrid,
  stepSelection,
  selectionToolbar
} from './studioRangeSelection'
import { spliceEnvelope, spliceMutes } from './spliceAutomation'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { planTrackCut, planStudioRepeat } from './useStudioTrackEdits'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { buildTransportPlaybackSequence } from './timelineTransportPlaybackSequence'
import { mapMixtapeProjectRows } from './mixtapeSnapshotSongMapper'
import { cutRangeChanges } from '@shared/mixtapeStudioEdits'
import { expect, it } from 'vitest'
import { studioMetronomeTicks } from './studioMetronome'
import {
  capturePersonalPreset,
  planPersonalPreset,
  planPersonalPresetForAllTransitions,
  isPersonalPreset,
  presetSides
} from './studioPersonalPresets'
import { listTransitionRanges } from './transitionDirectory'
import { studioTrackPhrases } from './studioTrackPhrases'
import { buildSelectionClip } from './mixtapeSamplePlacement'
import type { MixtapeTrack } from './types'
import { mapMixtapeSnapshotToSongInfo } from './mixtapeSnapshotSongMapper'
import { arrangementKey } from '@shared/mixtapeTrackPitch'

function track(id: string, startSec: number): MixtapeTrack {
  return {
    id,
    startSec,
    mixOrder: 1,
    title: id,
    duration: '02:00',
    durationSec: 120,
    artist: '',
    filePath: id,
    originPath: '',
    bpm: 120,
    originalBpm: 120
  }
}
it('extends the original loop on repeat and follows existing cuts and effects', () => {
  const song = track('a', 0)
  const runtime = () =>
    buildTrackRuntimeTempoSnapshot({ track: { ...song }, sourceDurationSec: 120 })
  song.instrumentalRanges = [
    { startSec: 4, endSec: 6 },
    { startSec: 9, endSec: 10 }
  ]
  const plan = planStudioRepeat(runtime(), 4, 8)!
  expect(plan.after).toEqual([{ startSec: 4, endSec: 8, repeatCount: 1 }])
  expect(plan.ranges.after.instrumentalRanges).toEqual([
    { startSec: 4, endSec: 6 },
    { startSec: 8, endSec: 10 },
    { startSec: 13, endSec: 14 }
  ])
  song.loopSegments = plan.after
  Object.assign(song, plan.ranges.after)
  const next = planStudioRepeat(runtime(), 4, 8)!
  expect(next.insert).toBe(12)
  expect(next.after[0].repeatCount).toBe(2)
  expect(planStudioRepeat(runtime(), 8, 12)).toMatchObject({ insert: 12, after: next.after })
  expect(planStudioRepeat(runtime(), 6, 10)).toBeUndefined()
  expect(planStudioRepeat(runtime(), 5, 7)).toBeUndefined()
  expect(planStudioRepeat(runtime(), 20, 24)?.after[1]).toEqual({
    startSec: 16,
    endSec: 20,
    repeatCount: 1
  })
  song.loopSegments = undefined
  song.studioCuts = [{ startSec: 2, endSec: 4, pass: 0 }]
  expect(planStudioRepeat(runtime(), 10, 14)?.after[0]).toEqual({
    startSec: 12,
    endSec: 16,
    repeatCount: 1
  })
})

it('selects an adjacent cell only after a deliberate drag collapses onto a single snap target', () => {
  const grid = [0, 4, 8, 12]
  expect(expandSingleSnap(4, 4, 10, grid)).toBe(8)
  expect(expandSingleSnap(4, 4, -9, grid)).toBe(0)
  expect(expandSingleSnap(12, 12, 8, grid)).toBe(8)
  expect(expandSingleSnap(4, 4, 2, grid)).toBe(4)
  expect(expandSingleSnap(4, 12, 5, grid)).toBe(12)
})
it('keeps actions beside a short range and inside a narrow, scrolled viewport', () => {
  const after = selectionToolbar(135, 64, 520)
  expect(after).toMatchObject({ beside: true, visible: true, selectWidth: 186, offset: 72 })
  const before = selectionToolbar(305, 65, 520)
  expect(before.offset + before.selectWidth + 87).toBe(-8)
  expect(selectionToolbar(25, 60, 340)).toMatchObject({ beside: true, selectWidth: 152 })
  const top = selectionToolbar(-160, 470, 440)
  expect(top.beside).toBe(false)
  expect(top.offset - 160).toBeGreaterThanOrEqual(8)
  expect(top.offset - 160 + top.selectWidth + 87).toBeLessThanOrEqual(432)
  expect(selectionToolbar(-300, 180, 700).visible).toBe(false)
  expect(selectionToolbar(701, 50, 700).visible).toBe(false)
})

it('steps through unique visible grid points, collapses at the anchor and reverses direction', () => {
  const grid = [0, 4, 4, 8, 8, 10.125]
  const left = stepSelection(4, undefined, -1, grid)
  expect(left).toEqual({ start: 0, end: 4 })
  expect(stepSelection(4, left, -1, grid)).toBe(left)
  expect(stepSelection(4, left, 1, grid)).toBeUndefined()
  const right = stepSelection(4, undefined, 1, grid)
  expect(right).toEqual({ start: 4, end: 8 })
  const end = stepSelection(4, right, 1, grid)
  expect(end).toEqual({ start: 4, end: 10.125 })
  expect(stepSelection(4, end, -1, grid)).toEqual(right)
  expect(stepSelection(4, right, -1, grid)).toBeUndefined()
})

it('keeps a free anchor across zoom changes and ignores tiny or rounded grid slivers', () => {
  const grid = [0, 2, 2.016, 4.000032, 5.5]
  const right = stepSelection(2.01, undefined, 1, grid)
  expect(right).toEqual({ start: 2.01, end: 4 })
  expect(stepSelection(2.01, right, 1, grid)).toEqual({ start: 2.01, end: 5.5 })
  expect(stepSelection(2.01, right, -1, [0, 2, 6])).toBeUndefined()
  expect(stepSelection(0, { start: 0, end: 5.5 }, -1, grid)).toEqual({ start: 0, end: 4 })
})

it('uses phrases, bars and individual beats in succession as the selection zoom increases', () => {
  const source = track('a', 10)
  const row = { track: source, startSec: 10, laneIndex: 0, startX: 0, width: 200 }
  const grid = (_: typeof row, _duration: number, bar: boolean) => (bar ? [10, 12] : [10, 10.5, 11])
  expect(selectionGrid(row, 120, 0, 120, grid)).toEqual([10, 12])
  const section = {
    startDownbeatOrdinal: 0,
    endDownbeatOrdinal: 10,
    confidence: 1,
    energy: 1,
    low: 0,
    high: 0,
    novelty: 0
  }
  source.studioSongStructure = {
    formatVersion: 2,
    algorithmVersion: 1,
    durationSec: 120,
    source: 'algorithmic',
    beatGridSignature: 'test',
    sections: [
      { ...section, kind: 'intro', startSec: 0, endSec: 20 },
      {
        ...section,
        kind: 'drop',
        startSec: 20,
        endSec: 120,
        startDownbeatOrdinal: 10,
        endDownbeatOrdinal: 60
      }
    ]
  }
  expect(selectionGrid(row, 120, 0, 120, grid)).toEqual([10, 30, 30, 130])
  expect(selectionGrid(row, 120, 0.95, 120, grid)).toEqual([10, 30, 30, 130])
  expect(selectionGrid(row, 120, 1, 120, grid)).toEqual([10, 12])
  expect(selectionGrid(row, 120, 3.95, 120, grid)).toEqual([10, 12])
  expect(selectionGrid(row, 120, 4, 120, grid)).toEqual([10, 10.5, 11])
  expect(selectionGrid(row, 120, 100, 120, grid)).toEqual([10, 10.5, 11])
})

it('accents bar starts and schedules each beat exactly once across a loop and lookahead boundary', () => {
  const grid = { beatAt: (s: number) => s * 2, timeAt: (b: number) => b / 2 }
  const anchor = { start: 2, end: 3, origin: 12, loop: true }
  expect([
    ...studioMetronomeTicks(grid, anchor, 11.8, 12.5),
    ...studioMetronomeTicks(grid, anchor, 12.5, 14)
  ]).toEqual([
    { time: 12, downbeat: true },
    { time: 12.5, downbeat: false },
    { time: 13, downbeat: true },
    { time: 13.5, downbeat: false }
  ])
  expect(studioMetronomeTicks(grid, { ...anchor, loop: false }, 13, 16)).toEqual([])
})
it('fits both sides of a saved EQ preset to a shorter overlap while preserving exterior points and bends', () => {
  const a = track('a', 0),
    b = track('b', 80)
  a.lowEnvelope = [
    { sec: 0, gain: 1 },
    { sec: 80, gain: 1, bend: 0.4 },
    { sec: 100, gain: 0.2 },
    { sec: 120, gain: 0.2 }
  ]
  const pair = (left: MixtapeTrack, right: MixtapeTrack) =>
    presetSides(
      listTransitionRanges(
        [left, right].map((track, laneIndex) => ({
          track,
          startSec: track.startSec!,
          laneIndex,
          startX: 0,
          width: 0
        })),
        () => 120
      )[0],
      () => 120
    )
  const saved = capturePersonalPreset(' Fade ', pair(a, b))!
  expect(isPersonalPreset(saved)).toBe(true)
  const next = planPersonalPreset(saved, pair(track('c', 0), track('d', 100))).find(
    (c) => c.id === 'c' && c.field === 'lowEnvelope'
  )!
  expect(next.after).toContainEqual({ sec: 110, gain: 0.2 })
  expect(next.after).toContainEqual({ sec: 100, gain: 1, bend: 0.4 })
  expect(next.after).toContainEqual({ sec: 0, gain: 1 })
  expect(isPersonalPreset({ name: 'Bad', sides: [{}, {}] })).toBe(false)

  const chain = [track('x', 0), track('y', 100), track('z', 200)]
  const rows = listTransitionRanges(
    chain.map((t, i) => ({
      track: t,
      startSec: t.startSec!,
      laneIndex: i % 2,
      startX: 0,
      width: 0
    })),
    () => 120
  )
  const batch = planPersonalPresetForAllTransitions(
    saved,
    rows,
    () => 120,
    () => false
  )
  expect(batch.appliedCount).toBe(2)
  expect(batch.skippedCount).toBe(0)
  // Middle track 'y' should have its outgoing tail edited without clobbering its incoming head
  const yLow = batch.changes.find((c) => c.id === 'y' && c.field === 'lowEnvelope')!
  expect(yLow.after).toContainEqual({ sec: 110, gain: 0.2 })

  const withLock = planPersonalPresetForAllTransitions(
    saved,
    rows,
    () => 120,
    (row) => row === rows[1]
  )
  expect(withLock.appliedCount).toBe(1)
  expect(withLock.skippedCount).toBe(1)
})
it('clips analyzed phrases to the source window and repeats them at their audible project offsets', () => {
  const t = track('a', 0)
  t.studioSourceWindow = { startSec: 10, endSec: 50 }
  t.loopSegment = { startSec: 0, endSec: 5, repeatCount: 1 }
  t.mixOutSec = 10
  t.studioSongStructure = {
    formatVersion: 2,
    algorithmVersion: 1,
    durationSec: 120,
    source: 'algorithmic',
    beatGridSignature: 'test',
    sections: [
      {
        kind: 'drop',
        startSec: 10,
        endSec: 15,
        startDownbeatOrdinal: 0,
        endDownbeatOrdinal: 2,
        confidence: 1,
        energy: 1,
        low: 0,
        high: 0,
        novelty: 0
      }
    ]
  }
  const phrases = studioTrackPhrases(t, 120)
  expect(phrases.map((p) => [p.kind, p.start, p.end])).toEqual([
    ['drop', 0, 5],
    ['drop', 5, 10]
  ])
  const row = { track: t, startSec: 48, startX: 0, width: 100, laneIndex: 1 }
  expect(buildSelectionClip(row, phrases[1], 'full')).toMatchObject({
    trackId: 'a',
    sourceStartSec: 5,
    sourceEndSec: 10,
    startSec: 53,
    followOffsetSec: 5
  })
})
it('exposes the project pitch without overwriting the source key used by the library', () => {
  const info = { key: '8A', originalKey: '8A', pitchSemitones: 1, startSec: 40 }
  const song = mapMixtapeSnapshotToSongInfo({ id: 'instance-b', infoJson: JSON.stringify(info) }, 0)
  expect(song).toMatchObject({
    mixtapeItemId: 'instance-b',
    key: '8A',
    mixtapeProjectKey: arrangementKey(info),
    mixtapeStartSec: 40
  })
  expect(song.mixtapeProjectKey).not.toBe(song.key)
})

it('splices only the selected repeat, then deletes through an existing seam', () => {
  const song = { ...track('song', 0), loopSegments: [{ startSec: 8, endSec: 16, repeatCount: 2 }] }
  const runtime = (t: MixtapeTrack) =>
    buildTrackRuntimeTempoSnapshot({ track: t, sourceDurationSec: 120 })
  const first = planTrackCut(runtime(song), 18, 22)
  expect(first).toEqual([{ startSec: 10, endSec: 14, pass: 1 }])
  const cut = runtime({ ...song, studioCuts: first })
  expect(cut.durationSec).toBe(132)
  expect(cut.timeMap.mapLocalToSource(18)).toBe(14)
  expect(cut.timeMap.mapLocalToSource(22)).toBe(10)
  const next = planTrackCut(cut, 17, 19)
  expect(next).toEqual([{ startSec: 9, endSec: 15, pass: 1 }])
  const plan = buildTransportPlaybackSequence({
    ...cut.timeMapInput,
    baseDurationSec: cut.baseDurationSec,
    mapBaseLocalToSource: (s) => s
  })
  expect(
    plan.segments
      .filter((s) => s.localStartSec >= 16 && s.localEndSec <= 20)
      .map((s) => [s.sourceStartSec, s.sourceEndSec])
  ).toEqual([
    [8, 10],
    [14, 16]
  ])
  expect(plan.totalPlanSec).toBe(132)
})
it('crops or moves arranged effects and retains source-aligned sample references', () => {
  const source = { ...track('a', 0), studioCuts: [{ startSec: 16, endSec: 32, pass: 0 }] }
  const clip = buildSelectionClip(
    { track: source, startSec: 0 } as Parameters<typeof buildSelectionClip>[0],
    { start: 15, end: 17 },
    'full'
  )
  expect(clip.sourceCuts).toEqual(source.studioCuts)
  source.studioCuts[0].endSec = 34
  expect(clip.sourceCuts?.[0].endSec).toBe(32)
  const ranges = cutRangeChanges(
    {
      vocalMuteRanges: [
        { startSec: 1, endSec: 6 },
        { startSec: 8, endSec: 10 },
        { startSec: 24, endSec: 28 }
      ]
    },
    4,
    16
  )
  expect(ranges.after.vocalMuteRanges).toEqual([
    { startSec: 1, endSec: 4 },
    { startSec: 12, endSec: 16 }
  ])
})
it('shows project edits on the matching library rows and ignores orphaned lock tokens', () => {
  const rows = mapMixtapeProjectRows(
    ['a', 'b', 'c'].map((id, i) => ({
      id,
      filePath: 'same.wav',
      infoJson: JSON.stringify({
        positionLockIds: [i < 2 ? 'pair' : 'orphan'],
        studioCuts: i === 1 ? [{ startSec: 1, endSec: 3, pass: 0 }] : []
      })
    })),
    {}
  )
  expect(rows.map((r) => [r.mixtapeLinked, r.mixtapeCutCount])).toEqual([
    [true, undefined],
    [true, 1],
    [undefined, undefined]
  ])
})

it('keeps the inaudible part of the source envelope when editing past a splice', () => {
  const sections = buildMixtapeTrackLoopSections(40, [], [{ startSec: 10, endSec: 30, pass: 0 }])
  const base = [
    { sec: 0, gain: 1 },
    { sec: 10, gain: 1 },
    { sec: 20, gain: 0.4 },
    { sec: 30, gain: 0.5 },
    { sec: 40, gain: 0.25 }
  ]
  const view = spliceEnvelope('volume', base, 40, sections)
  expect(view.points.filter((p) => p.sec === 10).map((p) => p.gain)).toEqual([1, 0.5])
  const saved = view.toSource(view.points.map((p) => (p.sec === 20 ? { ...p, gain: 0.7 } : p)))
  expect(saved.find((p) => p.sec === 20)?.gain).toBe(0.4)
  expect(saved.at(-1)?.gain).toBe(0.7)
  const mute = spliceMutes(
    [
      { startSec: 12, endSec: 18 },
      { startSec: 32, endSec: 35 }
    ],
    40,
    sections
  )
  expect(mute.segments).toEqual([{ startSec: 12, endSec: 15 }])
  expect(mute.toSource([])).toEqual([{ startSec: 12, endSec: 18 }])
})
