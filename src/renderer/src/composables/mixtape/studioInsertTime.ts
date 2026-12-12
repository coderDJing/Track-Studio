import { listPositionLocks } from '@shared/mixtapePositionLocks'
import { repeatRangeChanges, type CutState } from '@shared/mixtapeStudioEdits'
import {
  roundSampleSec as round,
  type ArrangementChanges,
  type MixtapeSampleClip,
  type OrderClock
} from '@shared/mixtapeSampleClips'
import { sampleMixtapeMasterGridBpmAtSec } from './mixtapeMasterGrid'
import { placeSampleAt, sampleAnchorId } from './mixtapeSampleLinks'
import { splitStudioSample } from './studioSampleSplit'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { transitionMusicalClock } from './timelineBeatNavigation'
import { shiftBlocksForGap } from './studioGapFx'
import { insertTimeGap } from './studioTimeGap'
import type { MixtapeTrack, TimelineTrackLayout } from './types'

export function insertClockTime(clock: OrderClock, at: number, length: number): OrderClock {
  const points = clock.bpmEnvelope
  if (points.length < 2) return clock
  const bpm = round(sampleMixtapeMasterGridBpmAtSec(points, at, points[0].bpm))
  const pivot = points.find((p) => p.sec === at) ?? { sec: at, bpm, source: 'manual' as const }
  return {
    ...clock,
    bpmEnvelope: [
      ...points.filter((p) => p.sec < at),
      pivot,
      { ...pivot, sec: round(at + length) },
      ...points.filter((p) => p.sec > at).map((p) => ({ ...p, sec: round(p.sec + length) }))
    ],
    bpmEnvelopeDurationSec: round(Math.max(at, clock.bpmEnvelopeDurationSec) + length)
  }
}

type PlanInput = {
  rows: TimelineTrackLayout[]
  clips: MixtapeSampleClip[]
  raw: MixtapeSampleClip[]
  lanes: ReadonlyMap<string, number>
  duration: (track: MixtapeTrack) => number
  sourceDuration: (track: MixtapeTrack) => number
  at: number
  bpm?: number
  length: number
}

export function planInsertTime(
  input: PlanInput
): ArrangementChanges | 'locked' | 'sampleEdge' | 'edge' {
  const { rows, clips, raw, lanes, duration, sourceDuration } = input
  const at = round(input.at),
    length = round(input.length)
  if (!Number.isFinite(at + length) || at < 0 || length < 0.01) return 'edge'
  const change: ArrangementChanges = {
    positions: [],
    samples: [],
    transition: {
      layout: rows.map(({ track, startSec }) => ({
        id: track.id,
        startSec,
        ...(track.startSec === undefined && { implicitStart: true as const }),
        locks: [...(track.positionLockIds ?? [])]
      })),
      automation: []
    }
  }
  const starts = new Map<string, number>()
  const tracks = new Map(rows.map((i) => [i.track.id, i.track]))
  const shifted = new Set(rows.filter((r) => round(r.startSec) >= at).map((r) => r.track.id))
  if (
    listPositionLocks([...tracks.values()]).some(
      (p) => shifted.has(p.first) !== shifted.has(p.second)
    )
  )
    return 'locked'
  for (const { track, startSec } of rows) {
    const id = track.id
    const move = shifted.has(id)
    const after = move ? round(startSec + length) : startSec
    starts.set(id, after)
    if (move || track.startSec === undefined)
      change.positions.push({
        id,
        before: startSec,
        after,
        ...(track.startSec === undefined && { beforeImplicit: true })
      })
    const local = round(at - startSec)
    if (move || local >= round(duration(track))) continue
    const runtime = buildTrackRuntimeTempoSnapshot({
      track: { ...track, startSec },
      sourceDurationSec: sourceDuration(track)
    })
    const map = runtime.timeMapInput
    const section = buildMixtapeTrackLoopSections(
      runtime.baseDurationSec,
      map.loopSegments,
      map.localCuts
    ).find((s) => s.displayEndSec > local)
    if (!section) return 'edge'
    const ranges = repeatRangeChanges(track, local, local + length, local, false)
    if (!ranges) return 'edge'
    const source = runtime.timeMap.mapLocalToSource(local)
    const cuts = track.studioCuts ?? []
    const next = insertTimeGap(cuts, local, length, source, section.repeatIndex)
    const mixOutSec = track.mixOutSec ?? null
    const before: CutState = { cuts, mixOutSec, ranges: ranges.before }
    const afterCut: CutState = {
      cuts: next,
      mixOutSec: mixOutSec === null ? null : round(mixOutSec + length),
      ranges: ranges.after
    }
    if (track.studioTrackBlocks?.length) {
      const clock = transitionMusicalClock({ track, startSec }, sourceDuration)
      const pivot = clock.beatAt(at)
      const beats = (length * (input.bpm ?? runtime.baseBpm)) / 60
      before.blocks = track.studioTrackBlocks
      afterCut.blocks = shiftBlocksForGap(
        track.studioTrackBlocks,
        round(pivot - clock.beatAt(startSec)),
        round(beats)
      )
    }
    change.timeCuts ??= []
    change.timeCuts.push({
      kind: 'cut',
      id,
      positionLockIds: [...(track.positionLockIds ?? [])],
      before,
      after: afterCut
    })
  }
  const original = new Map(raw.map((c) => [c.id, c]))
  for (const clip of clips) {
    const before = original.get(clip.id)
    if (!before) return 'sampleEdge'
    const track = tracks.get(clip.trackId)
    const span = sampleClipLength(clip, track ? sampleSourceDuration(track, duration, clip) : 0)
    const anchor = starts.get(sampleAnchorId(clip)) ?? 0
    const move = round(clip.startSec) >= at
    if (!move && round(clip.startSec + span) > at) {
      const split = splitStudioSample(clip, at, span, lanes.get(clip.id) ?? clip.laneIndex ?? 0)
      if (!split) return 'sampleEdge'
      for (const row of split.samples) {
        if (!row.after) return 'sampleEdge'
        const dest = row.before ? clip.startSec : at + length
        change.samples.push({
          id: row.id,
          before: row.before ? before : null,
          after: placeSampleAt(row.after, dest, anchor)
        })
      }
    } else if (move || (clip.followOffsetSec !== undefined && shifted.has(sampleAnchorId(clip)))) {
      change.samples.push({
        id: clip.id,
        before,
        after: placeSampleAt(clip, clip.startSec + (move ? length : 0), anchor)
      })
    }
  }
  return shifted.size || change.timeCuts?.length || change.samples.length ? change : 'edge'
}
