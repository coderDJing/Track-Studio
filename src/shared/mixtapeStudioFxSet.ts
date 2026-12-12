import { readKeyChange, type KeyChanges, type KeyChange } from './mixtapeKeyChange'
import {
  readStudioFxRanges,
  readStudioTransitionEffects,
  type StudioFxRanges,
  type StudioTrackFxRanges,
  type StudioTransitionEffect,
  type StudioTransitionFx
} from './mixtapeStudioTransitionFx'

export type StudioFxSet = {
  effects: StudioTransitionEffect[]
  ranges: StudioFxRanges
  keyChange?: KeyChange
}
export type StudioFxSetChange = {
  outgoingId: string
  incomingId: string
  before: StudioFxSet
  after: StudioFxSet
}
type TrackFx = {
  studioKeyChanges?: KeyChanges
  studioTransitionFx?: StudioTransitionFx
  studioTransitionFxRanges?: StudioTrackFxRanges
}

export function readStudioFxSet(raw: unknown): StudioFxSet | undefined {
  if (!raw || typeof raw !== 'object' || !('effects' in raw) || !('ranges' in raw)) return
  if (
    !Array.isArray(raw.effects) ||
    !raw.ranges ||
    typeof raw.ranges !== 'object' ||
    Array.isArray(raw.ranges)
  )
    return
  const effects = readStudioTransitionEffects(raw.effects)
  const ranges = readStudioFxRanges(raw.ranges)
  if (
    effects.length !== raw.effects.length ||
    Object.keys(ranges).length !== Object.keys(raw.ranges).length ||
    Object.keys(ranges).some((id) => !effects.some((effect) => effect === id))
  )
    return
  const keyChange = 'keyChange' in raw ? readKeyChange(raw.keyChange) : null
  if ('keyChange' in raw && !keyChange) return
  return { effects, ranges, ...(keyChange && { keyChange }) }
}

export function pairFxSet(track: TrackFx, incomingId: string): StudioFxSet {
  const keyChange = readKeyChange(track.studioKeyChanges?.[incomingId])
  return {
    effects: readStudioTransitionEffects(track.studioTransitionFx?.[incomingId]),
    ranges: readStudioFxRanges(track.studioTransitionFxRanges?.[incomingId]),
    ...(keyChange && { keyChange })
  }
}

export function applyPairFxSet(track: TrackFx, incomingId: string, set: StudioFxSet) {
  const fx = { ...track.studioTransitionFx },
    ranges = { ...track.studioTransitionFxRanges }
  if (set.effects.length) fx[incomingId] = [...set.effects]
  else delete fx[incomingId]
  if (Object.keys(set.ranges).length) ranges[incomingId] = readStudioFxRanges(set.ranges)
  else delete ranges[incomingId]
  if (set.keyChange || track.studioKeyChanges?.[incomingId]) {
    const map = { ...track.studioKeyChanges }
    if (set.keyChange) map[incomingId] = { ...set.keyChange }
    else delete map[incomingId]
    track.studioKeyChanges = map
  }
  track.studioTransitionFx = fx
  track.studioTransitionFxRanges = ranges
}
