import { linkedPositionTrackIds, listPositionLocks } from '@shared/mixtapePositionLocks'
import {
  roundSampleSec,
  type ArrangementChanges,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { placeSampleAt, sampleAnchorId } from './mixtapeSampleLinks'

type Span = {
  id: string
  lane: number
  start: number
  duration: number
  positionLockIds?: string[]
}

export function planArrangementMove(
  tracks: Span[],
  clips: MixtapeSampleClip[],
  raw: MixtapeSampleClip[],
  selection: ReadonlySet<string>,
  anchor: number,
  ripple: boolean
) {
  const trackIds = linkedPositionTrackIds(
    listPositionLocks(tracks),
    tracks.filter((t) => selection.has(t.id) || (ripple && t.start >= anchor)).map((t) => t.id)
  )
  const moving = tracks.filter((t) => trackIds.has(t.id))
  const fixed = tracks.filter((t) => !trackIds.has(t.id))
  const follows = (clip: MixtapeSampleClip) =>
    clip.followOffsetSec !== undefined && trackIds.has(sampleAnchorId(clip))
  const movingClips = clips.filter(
    (c) => selection.has('sample:' + c.id) || follows(c) || (ripple && c.startSec >= anchor)
  )
  const ids = new Set([...trackIds, ...movingClips.map((c) => 'sample:' + c.id)])
  const explicitlyMoving = movingClips.filter(
    (clip) => !follows(clip) || selection.has('sample:' + clip.id)
  )
  let min = Math.max(
    ...moving.map((t) => Math.min(0, -t.start)),
    ...explicitlyMoving.map((c) => -c.startSec)
  )
  let max = Infinity
  for (const item of moving) {
    for (const other of fixed) {
      if (item.lane !== other.lane) continue
      if (other.start < item.start)
        min = Math.max(min, Math.min(0, other.start + other.duration - item.start))
      else max = Math.min(max, Math.max(0, other.start - item.start - item.duration))
    }
  }
  const rawById = new Map(raw.map((c) => [c.id, c]))
  const startById = new Map(tracks.map((t) => [t.id, t.start]))
  const clamp = (delta: number) => roundSampleSec(Math.max(min, Math.min(max, delta)))
  function change(delta: number): ArrangementChanges {
    delta = clamp(delta)
    if (!delta) return { positions: [], samples: [] }
    return {
      positions: moving.map((t) => ({
        id: t.id,
        before: t.start,
        after: roundSampleSec(t.start + delta)
      })),
      samples: explicitlyMoving.flatMap((clip) => {
        const before = rawById.get(clip.id)
        if (!before) return []
        const target = roundSampleSec(clip.startSec + delta)
        let source = startById.get(sampleAnchorId(clip)) ?? 0
        if (follows(clip)) {
          source += delta
          if (roundSampleSec(Math.max(0, source + clip.followOffsetSec!)) === target) return []
        }
        return [{ id: clip.id, before, after: placeSampleAt(clip, target, source) }]
      })
    }
  }
  return { ids, clamp, change }
}

export function reverseArrangementChange(change: ArrangementChanges): ArrangementChanges {
  const moved = new Map(change.positions.map((p) => [p.id, p]))
  return {
    ...(change.timeMarkers
      ? {
          timeMarkers: change.timeMarkers.map(({ before, after }) => ({
            before: after,
            after: before
          }))
        }
      : {}),
    ...(change.timeCuts
      ? {
          timeCuts: change.timeCuts.map((edit) => ({
            ...edit,
            before: edit.after,
            after: edit.before
          }))
        }
      : {}),
    ...(change.mashupTrack
      ? { mashupTrack: { ...change.mashupTrack, insert: !change.mashupTrack.insert } }
      : {}),
    ...(change.mixOut
      ? {
          mixOut: { id: change.mixOut.id, before: change.mixOut.after, after: change.mixOut.before }
        }
      : {}),
    ...(change.tempoPairs
      ? { tempoPairs: { before: change.tempoPairs.after, after: change.tempoPairs.before } }
      : {}),
    ...(change.orderClock
      ? { orderClock: { before: change.orderClock.after, after: change.orderClock.before } }
      : {}),
    ...(change.order
      ? {
          order: change.order.map(({ id, before, after }) => ({ id, before: after, after: before }))
        }
      : {}),
    ...(change.transition
      ? {
          transition: {
            layout: change.transition.layout
              .filter(
                (item) => change.mashupTrack?.insert !== false || item.id !== change.mashupTrack.id
              )
              .map((item) => {
                const move = moved.get(item.id)
                if (!move) return item
                return {
                  id: item.id,
                  locks: item.locks,
                  startSec: move.after,
                  ...(move.afterImplicit && { implicitStart: true as const })
                }
              })
              .concat(
                change.mashupTrack?.insert
                  ? [
                      {
                        id: change.mashupTrack.id,
                        startSec: change.mashupTrack.startSec,
                        locks: []
                      }
                    ]
                  : []
              ),
            automation: change.transition.automation.map((edit) => ({
              ...edit,
              before: edit.after,
              after: edit.before
            }))
          }
        }
      : {}),
    positions: change.positions.map(({ id, before, after, beforeImplicit, afterImplicit }) => ({
      id,
      before: after,
      after: before,
      ...(afterImplicit && { beforeImplicit: true }),
      ...(beforeImplicit && { afterImplicit: true })
    })),
    samples: change.samples.map(({ id, before, after }) => ({ id, before: after, after: before }))
  }
}
