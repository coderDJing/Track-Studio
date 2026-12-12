import { createMixtapeMasterGrid, sampleMixtapeMasterGridBpmAtSec } from './mixtapeMasterGrid'
import type { StudioTempoPlan } from './mixtapeStudioTempo'
import type { MixtapeBpmPoint } from './types'
import { roundTrackTempoSec as round, clampTrackTempoNumber as clamp } from './trackTempoModel'

export type TempoScale = { minBpm: number; maxBpm: number }

export function readTempoScale(minBpm: number, maxBpm: number): TempoScale | undefined {
  if (
    Number.isFinite(minBpm) &&
    Number.isFinite(maxBpm) &&
    minBpm >= 2 &&
    maxBpm <= 999 &&
    maxBpm - minBpm >= 1
  )
    return { minBpm, maxBpm }
}

// Track starts and lengths round separately to 0.1 ms. An extra grid
// conversion can put their sum a few ticks past the authored lane endpoint.
// Treat that as the same boundary, never as a new constant tempo section.
export function tempoEditDuration(points: MixtapeBpmPoint[], audible: number) {
  const last = points.at(-1)?.sec
  return last && Math.abs(last - audible) < 0.001 ? last : audible
}

function tempoSeconds(points: MixtapeBpmPoint[], sec: number) {
  return round(clamp(sec, 0, points.at(-1)?.sec ?? 0))
}

export function insertTempoPoint(points: MixtapeBpmPoint[], sec: number) {
  const at = tempoSeconds(points, sec)
  const index = points.findIndex((p) => p.sec >= at)
  if (index < 1 || points[index].sec - at < 0.0002 || at - points[index - 1].sec < 0.0002)
    return points
  const next = points.slice()
  next.splice(index, 0, {
    sec: at,
    bpm: round(sampleMixtapeMasterGridBpmAtSec(points, at, points[0].bpm)),
    source: 'manual'
  })
  return next
}

export function moveTempoPoint(
  points: MixtapeBpmPoint[],
  index: number,
  bpm: number,
  sec = points[index].sec
) {
  const point = points[index],
    left = points[index - 1],
    right = points[index + 1]
  const x =
    left && right && right.sec - left.sec > 0.0004 && sec !== point.sec
      ? round(clamp(sec, left.sec + 0.0002, right.sec - 0.0002))
      : point.sec
  const y = round(bpm)
  if (x === point.sec && y === point.bpm) return points
  const next = points.slice()
  next[index] = { bpm: y, sec: x, source: 'manual' }
  return next
}

// Translate the two endpoints by the same amount so sloped segments keep their shape.
export function liftTempoSegment(
  points: MixtapeBpmPoint[],
  index: number,
  delta: number,
  range: TempoScale
) {
  const a = points[index],
    b = points[index + 1]
  if (!a || !b) return points
  const diff = clamp(
    delta,
    Math.min(0, range.minBpm - Math.min(a.bpm, b.bpm)),
    Math.max(0, range.maxBpm - Math.max(a.bpm, b.bpm))
  )
  return moveTempoPoint(moveTempoPoint(points, index, a.bpm + diff), index + 1, b.bpm + diff)
}

// A song owns its solo section. The neighboring transition anchors outside
// this interval are left in place, retaining both adjacent fades.
export function setSongTempo(points: MixtapeBpmPoint[], start: number, end: number, bpm: number) {
  const from = tempoSeconds(points, start),
    to = tempoSeconds(points, end)
  if (to - from < 0.001) return points
  const next = insertTempoPoint(insertTempoPoint(points, from), to)
  return next.map((p, i) => {
    if (p.sec < from - 0.0001 || p.sec > to + 0.0001) return p
    if ((p.sec === from && next[i + 1]?.sec === from) || (p.sec === to && next[i - 1]?.sec === to))
      return p
    return { ...p, bpm: round(bpm), source: 'manual' as const }
  })
}

export function tempoPointPlan(
  before: StudioTempoPlan,
  points: MixtapeBpmPoint[],
  duration: number
): StudioTempoPlan {
  const grid = (values: MixtapeBpmPoint[]) =>
    createMixtapeMasterGrid({
      points: values,
      fallbackBpm: values[0].bpm
    })
  const original = grid(before.snapshot.bpmEnvelope)
  const next = grid(points)

  // Source beat counts are invariant, including the final downbeat. Leave
  // every internal control point at the time selected by the pointer.
  const tail = points.at(-1)!,
    prev = points.at(-2)!
  const remaining = original.mapSecToBeats(duration) - next.mapSecToBeats(prev.sec)
  const end = round(prev.sec + (Math.max(0, remaining) * 120) / (prev.bpm + tail.bpm))
  // An extreme increase can bring the mix end before an earlier control
  // point. Compress the time axis in this case so no authored nodes disappear.
  const fit = original.mapSecToBeats(duration) / next.mapSecToBeats(tail.sec)
  const bpmEnvelope =
    end - prev.sec > 0.0001
      ? [...points.slice(0, -1), { ...tail, sec: end }]
      : points.map((p) => ({ ...p, sec: round(p.sec * fit) }))
  const committed = grid(bpmEnvelope)
  const warp = (sec: number) => round(committed.mapBeatsToSec(original.mapSecToBeats(sec)))
  return {
    snapshot: {
      ...before.snapshot,
      bpmEnvelope,
      bpmEnvelopeDurationSec: bpmEnvelope.at(-1)!.sec,
      gridPhaseOffsetSec: warp(before.snapshot.gridPhaseOffsetSec ?? 0),
      studioTempo:
        before.snapshot.studioTempo?.mode === 'glide' ? { mode: 'glide' } : { mode: 'manual' }
    },
    entries: before.entries.map(({ itemId, startSec }) => ({ itemId, startSec: warp(startSec) }))
  }
}
