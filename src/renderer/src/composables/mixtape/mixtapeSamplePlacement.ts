import {
  STUDIO_INPUT_LANE,
  STUDIO_SAMPLE_LANE_LIMIT,
  roundSampleSec,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import type { MixtapeTrack, TimelineTrackLayout } from './types'

type Span = { start: number; end: number }

export function buildSelectionClip(
  item: TimelineTrackLayout,
  span: Span,
  kind: MixtapeSampleClip['kind']
): MixtapeSampleClip {
  return {
    id: crypto.randomUUID(),
    trackId: item.track.id,
    ...(item.track.studioCuts?.length && {
      sourceCuts: item.track.studioCuts.map((c) => ({ ...c }))
    }),
    kind,
    sourceStartSec: span.start,
    sourceEndSec: span.end,
    startSec: roundSampleSec(Math.max(0, item.startSec + span.start)),
    followOffsetSec: roundSampleSec(span.start),
    gainDb: 0
  }
}
export function resolveSampleLanePlacements(
  clips: readonly MixtapeSampleClip[],
  lanes: readonly TimelineTrackLayout[][],
  durationOf: (track: MixtapeTrack) => number,
  studio = false
): Map<string, number> {
  const result = new Map<string, number>()
  if (!clips.length || (!studio && !lanes.length)) return result
  const tracksById = new Map(lanes.flat().map(({ track }) => [track.id, track]))
  const durations = new Map<string, number>()
  const duration = (track: MixtapeTrack) => {
    const cached = durations.get(track.id)
    if (cached !== undefined) return cached
    const resolved = durationOf(track)
    durations.set(track.id, resolved)
    return resolved
  }
  // Studio samples have dedicated rows. Song occupancy only applies to legacy layouts.
  const occupied: Span[][] = studio
    ? Array.from({ length: STUDIO_SAMPLE_LANE_LIMIT }, () => [])
    : lanes.map((lane) =>
        lane.map((item) => ({
          start: item.startSec,
          end: item.startSec + duration(item.track)
        }))
      )
  const movable: { id: string; span: Span }[] = []
  for (const clip of clips) {
    const track = tracksById.get(clip.trackId)
    const length = sampleClipLength(clip, track ? sampleSourceDuration(track, durationOf, clip) : 0)
    if (!length) continue
    const span = { start: clip.startSec, end: clip.startSec + length }
    const lane = clip.laneIndex
    if (studio && lane === STUDIO_INPUT_LANE) {
      result.set(clip.id, lane)
      continue
    }
    if (lane !== undefined && lane < occupied.length) {
      occupied[lane].push(span)
      result.set(clip.id, lane)
    } else movable.push({ id: clip.id, span })
  }
  // Legacy clips and clips folded into the two-track view take the lane with least overlap.
  for (const { id, span } of movable.sort((a, b) => a.span.start - b.span.start)) {
    let targetLane = 0
    let minOverlap = Infinity
    for (const [lane, spans] of occupied.entries()) {
      const overlap = spans.reduce(
        (total, other) =>
          total + Math.max(0, Math.min(span.end, other.end) - Math.max(span.start, other.start)),
        0
      )
      if (overlap >= minOverlap - 0.0001) continue
      minOverlap = overlap
      targetLane = lane
      if (overlap === 0) break
    }
    occupied[targetLane].push(span)
    result.set(id, targetLane)
  }
  return result
}
