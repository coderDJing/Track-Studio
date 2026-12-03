import { createMixtapeMasterGrid } from '@renderer/composables/mixtape/mixtapeMasterGrid'
import {
  BPM_POINT_SEC_EPSILON,
  clampTrackTempoNumber,
  roundTrackTempoSec
} from '@renderer/composables/mixtape/trackTempoModel'
import type { MixtapeBpmPoint, MixtapeTrack } from '@renderer/composables/mixtape/types'

export type BpmDragPointer = {
  sec: number
  bpm: number
  clientY?: number
}

export const MASTER_BPM_DRAG_STEP_PX = 8

export const clonePoints = (points: MixtapeBpmPoint[]) =>
  points.map((point) => ({
    sec: Number(point.sec),
    bpm: Number(point.bpm),
    source: point.source === 'auto' || point.source === 'manual' ? point.source : undefined
  }))

export const cloneTracks = (tracks: MixtapeTrack[]) => tracks.map((track) => ({ ...track }))

export const resolveTrackStartSec = (track: Pick<MixtapeTrack, 'startSec'> | null | undefined) => {
  const numeric = Number(track?.startSec)
  if (!Number.isFinite(numeric) || numeric < 0) return 0
  return roundTrackTempoSec(numeric)
}

export const buildTrackTargetSignature = (tracks: MixtapeTrack[]) =>
  JSON.stringify(tracks.map((track) => `${Number(track.bpm) || 0}:${resolveTrackStartSec(track)}`))

export const buildTrackStartBeatById = (
  tracks: MixtapeTrack[],
  points: MixtapeBpmPoint[],
  fallbackBpm: number,
  phaseOffsetSec: number = 0
) => {
  const masterGrid = createMixtapeMasterGrid({
    points,
    fallbackBpm,
    phaseOffsetSec
  })
  return new Map(
    tracks.map((track) => [
      String(track.id || ''),
      masterGrid.mapSecToBeats(resolveTrackStartSec(track))
    ])
  )
}

export const resolveLockedPointSec = (points: MixtapeBpmPoint[], index: number, bpm: number) => {
  const point = points[index]
  const previous = points[index - 1]
  const next = points[index + 1]
  if (!previous || !next) return point.sec

  // A pair at one timestamp represents a vertical tempo change.
  const gapBefore = point.sec - previous.sec
  const gapAfter = next.sec - point.sec
  const minimumGap = 2 * BPM_POINT_SEC_EPSILON
  if (Math.min(gapBefore, gapAfter) < minimumGap) return point.sec

  // The beat count of a linear ramp is its duration times its average BPM / 60.
  const duration = (gapBefore * (previous.bpm + point.bpm)) / (previous.bpm + bpm)
  return roundTrackTempoSec(
    clampTrackTempoNumber(previous.sec + duration, previous.sec + minimumGap, next.sec - minimumGap)
  )
}
