import {
  isStemMixPreset,
  projectClubCraftCurve,
  type ClubCraftMixPreset,
  type ClubCraftPresetLane
} from './clubCraftTransitionPresets'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, normalizeMixEnvelopePoints } from './gainEnvelope'
import { applyTransitionCurve, type TransitionPair } from './transitionPresets'
import type { MixtapeTrack } from './types'

export function buildClubCraftPresetEnvelope(input: {
  preset: ClubCraftMixPreset
  lane: ClubCraftPresetLane
  track: MixtapeTrack
  startSec: number
  duration: number
  target: TransitionPair
}) {
  const { preset, lane, track, startSec, duration, target } = input
  const param = lane.param
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
  const base = normalizeMixEnvelopePoints(param, track[field] ?? [], duration)
  const after = applyTransitionCurve({
    param,
    target,
    outgoing: lane.side === 'outgoing',
    trackStart: startSec,
    duration,
    points: base,
    curve: projectClubCraftCurve(param, lane.points, target, target.beatClock),
    absoluteLevel: param !== 'volume' || isStemMixPreset(preset)
  })
  return { field, base, after }
}
