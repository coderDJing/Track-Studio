// Fixed and held-then-glide tempo modes adapted from ClubCraft crates/core/src/timeline.rs at 9afec47.
// Copyright (c) 2026 the ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.
import type { StudioTempoPreset } from '@shared/mixtapeArrangement'
import type { MixtapeBpmPoint, MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack } from './types'
import { createMixtapeMasterGrid, sampleMixtapeMasterGridBpmAtSec } from './mixtapeMasterGrid'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { normalizeTrackBpmValue, roundTrackTempoSec } from './trackTempoModel'

type BeatPoint = { beat: number; bpm: number }
type TrackSpan = { id: string; start: number; end: number; bpm: number }
export type StudioTempoPlan = {
  snapshot: MixtapeProjectBpmEnvelopeSnapshot
  entries: { itemId: string; startSec: number }[]
}
const epsilon = 0.0001

function valueAt(points: BeatPoint[], beat: number) {
  const i = points.findIndex((point) => point.beat > beat + epsilon)
  if (i === 0) return points[0].bpm
  if (i < 0) return points.at(-1)!.bpm
  const a = points[i - 1]
  const b = points[i]
  return a.bpm + ((b.bpm - a.bpm) * (beat - a.beat)) / (b.beat - a.beat)
}

function makeBeatTempo(spans: TrackSpan[], preset: StudioTempoPreset): BeatPoint[] {
  const lastBeat = Math.max(...spans.map((span) => span.end))
  if (preset.mode === 'fixed')
    return [
      { beat: 0, bpm: preset.bpm },
      { beat: lastBeat, bpm: preset.endBpm ?? preset.bpm }
    ]
  const points: BeatPoint[] = [{ beat: 0, bpm: spans[0].bpm }]
  function push(beat: number, bpm: number) {
    const latest = points.at(-1)
    if (!latest || Math.abs(latest.beat - beat) > epsilon || latest.bpm !== bpm)
      points.push({ beat, bpm })
  }
  for (let i = 1; i < spans.length; i++) {
    const incoming = spans[i]
    const outgoing = spans
      .slice(0, i)
      .reverse()
      .find((span) => span.end > incoming.start + epsilon)
    const atStart = valueAt(points, incoming.start)
    while (points.at(-1) && points.at(-1)!.beat > incoming.start + epsilon) points.pop()
    push(incoming.start, atStart)
    if (!outgoing) {
      push(incoming.start, incoming.bpm)
      continue
    }
    const end = Math.min(outgoing.end, incoming.end)
    push((incoming.start + end) / 2, atStart)
    push(end, incoming.bpm)
  }
  push(lastBeat, points.at(-1)!.bpm)
  return points
}

function writeTempoPoints(points: BeatPoint[], initialSec = 0): MixtapeBpmPoint[] {
  let sec = initialSec
  return points.map(({ beat, bpm }, index) => {
    const last = points[index - 1]
    if (last) {
      // FRKB interpolates tempo linearly in seconds. The mean-BPM integral keeps each
      // authored beat boundary exact while representing the glide as an editable line.
      sec += (120 * (beat - last.beat)) / (bpm + last.bpm)
    }
    return { sec: roundTrackTempoSec(sec), bpm: Number(bpm.toFixed(4)), source: 'auto' }
  })
}

function tempoLayout(
  before: MixtapeProjectBpmEnvelopeSnapshot,
  tracks: MixtapeTrack[],
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  const fallbackBpm = before.bpmEnvelope[0]?.bpm || 128
  const clock = createMixtapeMasterGrid({ points: before.bpmEnvelope, fallbackBpm })
  const spans = tracks
    .flatMap((track): TrackSpan[] => {
      const startSec = Math.max(0, Number(track.startSec) || 0)
      const sourceDurationSec = sourceDurationOf(track)
      if (!(sourceDurationSec > 0)) return []
      const runtime = buildTrackRuntimeTempoSnapshot({
        track,
        sourceDurationSec,
        previewClock: before
      })
      const duration = Math.min(runtime.durationSec, track.mixOutSec ?? Infinity)
      return duration > 0
        ? [
            {
              id: track.id,
              start: clock.mapSecToBeats(startSec),
              end: clock.mapSecToBeats(startSec + duration),
              bpm:
                normalizeTrackBpmValue(track.gridBaseBpm ?? track.originalBpm ?? track.bpm) ??
                fallbackBpm
            }
          ]
        : []
    })
    .sort((a, b) => a.start - b.start)
  return { spans, clock, fallbackBpm }
}

export function buildStudioTempoPlan(input: {
  before: MixtapeProjectBpmEnvelopeSnapshot
  tracks: MixtapeTrack[]
  sourceDurationOf: (track: MixtapeTrack) => number
  preset: StudioTempoPreset
  appendedIds?: ReadonlySet<string>
}): StudioTempoPlan | null {
  const { before, tracks, sourceDurationOf, preset, appendedIds } = input
  const { spans, clock, fallbackBpm } = tempoLayout(before, tracks, sourceDurationOf)
  if (!spans.length || spans.length !== tracks.length) return null
  if (preset.mode === 'manual') {
    // New songs inherit the last authored BPM. They never regenerate a manual lane.
    const tail = before.bpmEnvelope.at(-1)
    if (!tail) return null
    const end = roundTrackTempoSec(clock.mapBeatsToSec(Math.max(...spans.map((s) => s.end))))
    const extend = end > tail.sec + epsilon
    return {
      snapshot: {
        ...before,
        studioTempo: preset,
        bpmEnvelope: extend ? [...before.bpmEnvelope, { ...tail, sec: end }] : before.bpmEnvelope,
        bpmEnvelopeDurationSec: Math.max(before.bpmEnvelopeDurationSec, end)
      },
      entries: tracks
        .filter((t) => !appendedIds || appendedIds.has(t.id))
        .map((t) => ({ itemId: t.id, startSec: t.startSec ?? 0 }))
    }
  }
  // Keep an existing full-set ramp intact on append. Extend its final speed
  // rather than jumping back into the slope of a longer, regenerated ramp.
  const recipe = makeBeatTempo(
    spans,
    appendedIds && preset.mode === 'fixed' && preset.endBpm
      ? { mode: 'fixed', bpm: preset.endBpm }
      : preset
  )
  let bpmEnvelope = writeTempoPoints(recipe)
  if (appendedIds && before.bpmEnvelope.length) {
    const incomingStarts = tracks
      .filter(({ id }) => appendedIds.has(id))
      .map(({ startSec }) => Number(startSec) || 0)
    if (!incomingStarts.length) return null
    const points = before.bpmEnvelope
    // A hand-edited point owns both adjoining spans, including the next anchor.
    const protectedEnd = points.reduce(
      (end, point, index) =>
        point.source === 'manual' ? Math.max(end, points[index + 1]?.sec ?? point.sec) : end,
      0
    )
    const existingStarts = tracks
      .filter(({ id }) => !appendedIds.has(id))
      .map(({ startSec }) => Number(startSec) || 0)
    const boundarySec = Math.max(
      Math.min(before.bpmEnvelopeDurationSec, ...incomingStarts),
      protectedEnd,
      ...existingStarts
    )
    const boundaryBeat = clock.mapSecToBeats(boundarySec)
    const extension = recipe.filter(({ beat }) => beat > boundaryBeat + epsilon)
    if (!extension.length) return null
    const prefix = points.filter(({ sec }) => sec <= boundarySec)
    const last = prefix.at(-1)
    const bpm =
      last?.sec === boundarySec
        ? last.bpm
        : sampleMixtapeMasterGridBpmAtSec(points, boundarySec, fallbackBpm)
    const target = valueAt(recipe, boundaryBeat)
    const join = Math.min(boundaryBeat + 1, extension[0].beat)
    const tail = writeTempoPoints(
      [
        { beat: boundaryBeat, bpm },
        ...(bpm !== target && join < extension[0].beat
          ? [{ beat: join, bpm: valueAt(recipe, join) }]
          : []),
        ...extension
      ],
      boundarySec
    )
    bpmEnvelope = [...prefix, ...(prefix.at(-1)?.sec === tail[0].sec ? tail.slice(1) : tail)]
  }
  const bpmEnvelopeDurationSec = bpmEnvelope.at(-1)?.sec ?? 0
  if (bpmEnvelopeDurationSec <= 0 || bpmEnvelope.length < 2) return null
  const rebuilt = createMixtapeMasterGrid({ points: bpmEnvelope, fallbackBpm })
  return {
    snapshot: {
      bpmEnvelope,
      bpmEnvelopeDurationSec,
      gridPhaseOffsetSec: appendedIds
        ? (before.gridPhaseOffsetSec ?? 0)
        : roundTrackTempoSec(
            rebuilt.mapBeatsToSec(clock.mapSecToBeats(before.gridPhaseOffsetSec ?? 0))
          ),
      ...(before.freeTempoPairs?.length ? { freeTempoPairs: before.freeTempoPairs } : {}),
      studioTempo: preset
    },
    entries: spans
      .filter(({ id }) => !appendedIds || appendedIds.has(id))
      .map(({ id, start }) => ({
        itemId: id,
        startSec: roundTrackTempoSec(rebuilt.mapBeatsToSec(start))
      }))
  }
}
