import { personalLanes, projectPersonalCurve, type PersonalPreset } from './studioPersonalPresets'
import type { TransitionPair } from './transitionPresets'
import { studioStemParams, studioToneParams } from './studioTransitionControls'
import { buildClubCraftPresetEnvelope } from './clubCraftPresetEnvelope'
import { clubCraftMixPresetLanes, type ClubCraftPresetLane } from './clubCraftTransitionPresets'
import type { MixtapeTrack } from './types'
import { sliceEnvelope } from './gainEnvelopeEditing'
import { normalizeMixEnvelopePoints, sampleMixEnvelopeAtSec } from './gainEnvelope'
import { commitWindowPoints } from './transitionCurveWindow'
import {
  studioInitialEnvelopeKey,
  type StudioInitialEnvelopeKeys
} from '@shared/mixtapeStudioInitialAutomation'
import { overlapFadeGain } from './transitionLengthFade'

export const studioMixStyles = ['bassSwap', 'equalPower', 'linear', 'smooth'] as const
export type StudioMixStyle = (typeof studioMixStyles)[number]
export function studioMixLanes(style: StudioMixStyle = 'bassSwap'): readonly ClubCraftPresetLane[] {
  if (style === 'bassSwap') return clubCraftMixPresetLanes(style)
  const steps = style === 'linear' ? 1 : 16
  return (['outgoing', 'incoming'] as const).map((side) => ({
    param: 'volume',
    side,
    points: Array.from({ length: steps + 1 }, (_, i) => {
      const progress = i / steps
      return [
        progress,
        overlapFadeGain(style, side === 'outgoing' ? 1 - progress : progress)
      ] as const
    })
  }))
}
type MixLane =
  | ClubCraftPresetLane
  | {
      side: ClubCraftPresetLane['side']
      param: (typeof studioToneParams)[number]['id'] | (typeof studioStemParams)[number]
      personal: PersonalPreset['sides'][number]['volume']
      swap?: NonNullable<PersonalPreset['swaps']>[number]
    }
export function mixLanes(style?: StudioMixStyle, personal?: PersonalPreset): readonly MixLane[] {
  if (!personal) return studioMixLanes(style)
  return (['outgoing', 'incoming'] as const).flatMap((side, index) =>
    personalLanes(personal, index).map((lane) => ({ ...lane, side }))
  )
}
export function buildMixEnvelope(input: {
  lane: MixLane
  track: MixtapeTrack
  startSec: number
  duration: number
  target: TransitionPair
}) {
  const { lane, track, startSec, duration, target } = input
  if (!('personal' in lane))
    return buildClubCraftPresetEnvelope({ ...input, lane, preset: 'bassSwap' })
  // Personal curves are already in absolute gain, including steps and bends.
  const field = `${lane.param}Envelope` as const
  const base = normalizeMixEnvelopePoints(lane.param, track[field] ?? [], duration)
  const start = Math.max(0, Number((target.start - startSec).toFixed(4)))
  const end = Math.min(duration, Number((target.end - startSec).toFixed(4)))
  const window = { start, end, begin: target.start, finish: target.end }
  const inside = projectPersonalCurve(lane, window, lane.side === 'outgoing', target.beatClock)
  const points = commitWindowPoints(lane.param, base, window, inside, duration)
  return { field, base, after: normalizeMixEnvelopePoints(lane.param, points, duration) }
}
// A middle song may have just one editable join. Keep the opposite fade
// on its source audio even if this song's new in-point changed its local clock.
export function keepMixFade(
  clip: {
    original: MixtapeTrack
    workingTrack: MixtapeTrack
    workingKeys: StudioInitialEnvelopeKeys
    startSec: number
    clipDuration: number
    canInitialize: boolean
  },
  start: number,
  end: number,
  originalStart: number
) {
  if (!clip.canInitialize) return
  const sec = (n: number) => Number(n.toFixed(4))
  const left = sec(start - clip.startSec),
    right = sec(end - clip.startSec)
  const old = sec(originalStart)
  for (const param of ['volume', 'low', 'mid', 'high', ...studioStemParams] as const) {
    const field = `${param}Envelope` as const
    const previous = clip.original[field]
    if (!previous?.length) continue
    const inside = sliceEnvelope(param, previous, old, sec(old + right - left)).map((p) => ({
      ...p,
      sec: sec(left + p.sec - old)
    }))
    const base = normalizeMixEnvelopePoints(
      param,
      clip.workingTrack[field] ?? [],
      clip.clipDuration
    )
    const points = commitWindowPoints(
      param,
      base,
      { start: left, end: right, begin: start, finish: end },
      inside,
      clip.clipDuration
    )
    const after = normalizeMixEnvelopePoints(param, points, clip.clipDuration)
    clip.workingTrack[field] = after
    clip.workingKeys[field] = studioInitialEnvelopeKey(after)
  }
}
export function studioMixGraph(
  style: StudioMixStyle,
  side: ClubCraftPresetLane['side'],
  personal?: PersonalPreset
) {
  if (personal) {
    const points = personal.sides[side === 'outgoing' ? 0 : 1].volume
    return (
      'M' +
      Array.from({ length: 77 }, (_, i) => [
        i,
        13 - 11 * sampleMixEnvelopeAtSec('volume', points, i / 76)
      ]).join('L')
    )
  }
  const lane = studioMixLanes(style).find((l) => l.param === 'volume' && l.side === side)!
  const trace = lane.points.map(([x, y]) => [76 * x, 13 - 11 * y])
  return 'M' + trace.join('L') + 'H76'
}
