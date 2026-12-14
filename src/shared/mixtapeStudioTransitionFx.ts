import { readScratch, type ScratchSettings } from './mixtapeScratch'
import { normalizeMixtapeEnvelopeBend } from './mixtapeEnvelopeBend'
export const studioAmbience = ['room', 'hall', 'reverbFilter', 'plateHall'] as const
const studioVocals = ['vocalPolish', 'vocalThicken'] as const
export const studioFxGroups = {
  scratch: ['scratch'],
  mix: ['filter', 'echo', 'brake', 'noise', 'pump', 'reverb'],
  time: [
    'delay',
    'mixerEcho',
    'dubEcho',
    'echoFilter',
    'pingPong',
    'revDelay',
    'spiral',
    'helix',
    'creativeDelay'
  ],
  motion: [
    'gate',
    'trans',
    'flanger',
    'phaser',
    'chorus',
    'autopan',
    'filterLfo',
    'pitch',
    'alarm'
  ],
  rise: ['riser', 'builder', 'liftOff', 'groove', 'alarmGate', 'inharmonic'],
  tone: ['crusher', 'overdrive', 'distortion', 'exciter', 'bassBoost', 'compressor'],
  special: ['reverser', 'slipRoll', 'spinback', 'multiband', 'voiceOver', 'dualFilter', 'toneBulk'],
  voice: [...studioAmbience, ...studioVocals],
  space: ['haas', 'widener', 'imager']
} as const
export const studioInsertEffects = [
  ...studioFxGroups.motion,
  ...studioFxGroups.rise,
  ...studioFxGroups.tone,
  ...studioFxGroups.special,
  ...studioFxGroups.space,
  ...studioVocals
] as const
export const studioBeatEffects = [
  'scratch',
  'reverser',
  'slipRoll',
  'spinback',
  ...studioFxGroups.motion,
  ...studioFxGroups.time,
  ...studioFxGroups.rise
] as const
export const studioTransitionEffects = [
  ...studioFxGroups.mix,
  ...studioFxGroups.scratch,
  ...studioFxGroups.time,
  ...studioInsertEffects,
  ...studioAmbience
] as const
export type StudioTransitionEffect = (typeof studioTransitionEffects)[number]
// A curated bank. Shared effects have one lane even when accessed from another category.
export const studioMixerEffects = [
  'delay',
  'mixerEcho',
  'pingPong',
  'plateHall',
  'flanger',
  'phaser',
  'filterLfo',
  'trans'
] as const satisfies readonly StudioTransitionEffect[]
export type StudioTransitionFx = Record<string, StudioTransitionEffect[]>

export function readStudioTransitionEffects(raw: unknown): StudioTransitionEffect[] {
  return Array.isArray(raw) ? studioTransitionEffects.filter((effect) => raw.includes(effect)) : []
}

export function readStudioTransitionFx(raw: unknown): StudioTransitionFx {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw)
      .map(([id, value]) => [id, readStudioTransitionEffects(value)] as const)
      .filter(([id, effects]) => id && effects.length)
  )
}

export const STUDIO_FILTER_Q = 1.067
export const STUDIO_FILTER_MIN_Q = 0.5
export const STUDIO_FILTER_MAX_Q = 4
export type StudioFxPoint = {
  at: number
  amount: number
  q?: number
  pitch?: number
  gateWidth?: number
  feedbackScale?: number
  bend?: number
}
export const delayDivisions = [0.125, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1] as const
export type StudioDelaySettings = { beats: number; feedback: number }
export function defaultDelaySettings(effect: StudioTransitionEffect): StudioDelaySettings {
  return {
    beats: effect === 'dubEcho' ? 0.75 : 0.5,
    feedback:
      effect === 'mixerEcho'
        ? 0.72
        : effect === 'pingPong'
          ? 0.56
          : effect === 'dubEcho'
            ? 0.67
            : effect === 'spiral'
              ? 0.57
              : 0.42
  }
}
function readDelay(
  effect: StudioTransitionEffect,
  value: unknown
): StudioDelaySettings | undefined {
  if (
    !studioFxGroups.time.some((key) => key === effect) ||
    !value ||
    typeof value !== 'object' ||
    !('beats' in value) ||
    !('feedback' in value)
  )
    return
  const { beats, feedback } = value
  if (
    typeof beats !== 'number' ||
    !delayDivisions.some((n) => n === beats) ||
    typeof feedback !== 'number' ||
    !Number.isFinite(feedback) ||
    feedback < 0 ||
    feedback > 0.8
  )
    return
  return { beats, feedback }
}
// Bit 0 low, bit 1 mid, bit 2 high. An omitted mask keeps the full-band path untouched.
export function supportsFxBands(effect: StudioTransitionEffect) {
  return (
    effect === 'slipRoll' ||
    (studioFxGroups.mix.some((k) => k === effect) && effect !== 'noise') ||
    studioAmbience.some((k) => k === effect) ||
    studioFxGroups.time.some((k) => k === effect) ||
    studioFxGroups.motion.some((k) => k === effect && k !== 'alarm')
  )
}
function readBands(effect: StudioTransitionEffect, value: unknown) {
  return supportsFxBands(effect) &&
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value < 7
    ? { bands: value }
    : {}
}
export const fxPeriods = [0.125, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1, 2, 4, 5, 8, 16, 32] as const
const defaultPeriods: Partial<Record<StudioTransitionEffect, number>> = {
  gate: 0.5,
  trans: 0.5,
  slipRoll: 0.5,
  autopan: 4,
  filterLfo: 4,
  flanger: 8,
  phaser: 8,
  chorus: 5
}
export const defaultFxPeriod = (effect: StudioTransitionEffect) => defaultPeriods[effect]
function readPeriod(effect: StudioTransitionEffect, raw: unknown) {
  return defaultFxPeriod(effect) &&
    typeof raw === 'number' &&
    fxPeriods.some((period) => period === raw)
    ? { period: raw }
    : {}
}
export type StudioFxRange = {
  // Transition deck is independent of the scratch head's left/right cue.
  scratchDeck?: 'incoming'
  scratch?: ScratchSettings
  period?: number
  bands?: number
  delay?: StudioDelaySettings
  start: number
  end: number
  mix?: number
  curve?: StudioFxPoint[]
}

export function hasCustomFxParameters(range: StudioFxRange): boolean {
  return !!(
    range.curve?.length ||
    range.mix !== undefined ||
    range.delay !== undefined ||
    range.period !== undefined ||
    range.bands !== undefined ||
    range.scratch !== undefined
  )
}

export function resetFxRangeParameters(range: StudioFxRange): StudioFxRange {
  return {
    start: range.start,
    end: range.end,
    ...(range.scratchDeck ? { scratchDeck: range.scratchDeck } : {})
  }
}

export function planDuplicateFxBlock(range: StudioFxRange): StudioFxRange | null {
  const span = range.end - range.start
  if (!(span > 0.0001)) return null
  if (range.end + span <= 1 + 1e-6) {
    return { ...range, start: range.end, end: Math.min(1, range.end + span) }
  }
  if (range.start - span >= -1e-6) {
    return { ...range, start: Math.max(0, range.start - span), end: range.start }
  }
  return null
}
export const STUDIO_FX_MAX_POINTS = 128
export function readStudioFxCurve(
  value: unknown,
  signed = false,
  delay = false,
  pitch = false,
  trans = false
): StudioFxPoint[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > STUDIO_FX_MAX_POINTS) return
  const points: StudioFxPoint[] = []
  for (const point of value) {
    if (
      !point ||
      !Number.isFinite(point.at) ||
      !Number.isFinite(point.amount) ||
      point.at < 0 ||
      point.at > 1 ||
      point.amount < (signed ? -1 : 0) ||
      point.amount > 1 ||
      point.at <= (points.at(-1)?.at ?? -1)
    )
      return
    if (
      point.q !== undefined &&
      (!signed ||
        !Number.isFinite(point.q) ||
        point.q < STUDIO_FILTER_MIN_Q ||
        point.q > STUDIO_FILTER_MAX_Q)
    )
      return
    if (
      point.feedbackScale !== undefined &&
      (!delay ||
        !Number.isFinite(point.feedbackScale) ||
        point.feedbackScale < 0 ||
        point.feedbackScale > 1)
    )
      return
    if (
      point.pitch !== undefined &&
      (!pitch || !Number.isFinite(point.pitch) || Math.abs(point.pitch) > 12)
    )
      return
    if (
      point.gateWidth !== undefined &&
      (!trans || !Number.isFinite(point.gateWidth) || point.gateWidth < 0 || point.gateWidth > 1)
    )
      return
    points.push({
      ...(point.gateWidth !== undefined && { gateWidth: point.gateWidth }),
      ...(point.pitch !== undefined && { pitch: point.pitch }),
      ...normalizeMixtapeEnvelopeBend(point.bend),
      ...(point.feedbackScale !== undefined && { feedbackScale: point.feedbackScale }),
      at: point.at,
      amount: point.amount,
      ...(point.q !== undefined && { q: point.q })
    })
  }
  return points[0].at === 0 && points.at(-1)?.at === 1 ? points : undefined
}
// Block boundaries are beats from the start of the song instance. Normalized
// control points stay attached to the block across tempo and length edits.
export type StudioTrackBlock = Pick<
  StudioFxRange,
  'mix' | 'curve' | 'delay' | 'bands' | 'period' | 'scratch'
> & {
  id: string
  effect: StudioTransitionEffect
  startBeat: number
  endBeat: number
}
export const TRACK_BLOCK_LIMIT = 128
export function readStudioTrackBlocks(raw: unknown): StudioTrackBlock[] {
  if (!Array.isArray(raw) || raw.length > TRACK_BLOCK_LIMIT) return []
  const result: StudioTrackBlock[] = []
  const ids = new Set<string>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const { id, effect, startBeat, endBeat, mix } = value
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      ids.has(id) ||
      !studioTransitionEffects.includes(effect) ||
      !Number.isFinite(startBeat) ||
      startBeat < 0 ||
      !Number.isFinite(endBeat) ||
      endBeat <= startBeat ||
      endBeat > 1000000
    )
      continue
    const curve = readStudioFxCurve(
      value.curve,
      effect === 'filter',
      studioFxGroups.time.some((key) => key === effect),
      effect === 'pitch',
      effect === 'trans'
    )
    const delay = readDelay(effect, value.delay)
    result.push({
      ...(effect === 'scratch' && { scratch: readScratch(value.scratch) }),
      ...readBands(effect, value.bands),
      ...readPeriod(effect, value.period),
      ...(delay && { delay }),
      id,
      effect,
      startBeat,
      endBeat,
      ...(curve && { curve }),
      ...(Number.isFinite(mix) && mix >= 0 && mix < 1 && { mix })
    })
    ids.add(id)
  }
  return result
}

export type StudioFxRanges = Partial<Record<StudioTransitionEffect, StudioFxRange>>
export type StudioTrackFxRanges = Record<string, StudioFxRanges>

export function readStudioFxRanges(raw: unknown): StudioFxRanges {
  return parseEffectRanges(raw, false)
}
// Sample bounds are seconds on the source, so independent cuts share the same automation.
export function readSampleStudioFxRanges(raw: unknown): StudioFxRanges {
  return parseEffectRanges(raw, true)
}
function parseEffectRanges(raw: unknown, sourceTime: boolean): StudioFxRanges {
  if (!raw || typeof raw !== 'object') return {}
  const ranges: StudioFxRanges = {}
  for (const effect of studioTransitionEffects) {
    const range: unknown = Object.getOwnPropertyDescriptor(raw, effect)?.value
    if (!range || typeof range !== 'object' || !('start' in range) || !('end' in range)) continue
    const { start, end } = range
    if (
      typeof start === 'number' &&
      typeof end === 'number' &&
      start >= 0 &&
      start < end &&
      (sourceTime ? Number.isFinite(end) : end <= 1)
    ) {
      const rawMix = 'mix' in range ? range.mix : undefined
      const mix = typeof rawMix === 'number' && rawMix >= 0 && rawMix < 1 ? rawMix : undefined
      const curve = readStudioFxCurve(
        'curve' in range ? range.curve : undefined,
        effect === 'filter',
        studioFxGroups.time.some((key) => key === effect),
        effect === 'pitch',
        effect === 'trans'
      )
      const delay = readDelay(effect, 'delay' in range ? range.delay : undefined)
      const mask = readBands(effect, 'bands' in range ? range.bands : undefined)
      const speed = readPeriod(effect, 'period' in range ? range.period : undefined)
      if (
        effect === 'scratch' ||
        sourceTime ||
        start !== 0 ||
        end !== 1 ||
        mix !== undefined ||
        curve ||
        delay ||
        mask.bands ||
        speed.period
      )
        ranges[effect] = {
          start,
          end,
          ...mask,
          ...speed,
          ...(effect === 'scratch' && {
            ...(!sourceTime &&
              'scratchDeck' in range &&
              range.scratchDeck === 'incoming' && { scratchDeck: 'incoming' as const }),
            scratch: readScratch('scratch' in range ? range.scratch : undefined)
          }),
          ...(delay && { delay }),
          ...(mix !== undefined && { mix }),
          ...(curve && { curve })
        }
    }
  }
  return ranges
}

// Sample blocks keep source coordinates, so a trim or split can hide and
// reveal gestures without discarding their automation.
export type SampleFxBlock = {
  id: string
  effect: StudioTransitionEffect
  range: StudioFxRange
}
export function readSampleFxBlocks(raw: unknown): SampleFxBlock[] {
  if (!Array.isArray(raw) || raw.length > TRACK_BLOCK_LIMIT) return []
  const result: SampleFxBlock[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const { id, effect: key } = value
    if (typeof id !== 'string' || !id || id.length > 128 || seen.has(id)) continue
    const effect = studioTransitionEffects.find((e) => e === key)
    if (!effect) continue
    const range = readSampleStudioFxRanges({ [effect]: value.range })[effect]
    if (!range) continue
    seen.add(id)
    result.push({ id, effect, range })
  }
  return result
}

export function readStudioTrackFxRanges(raw: unknown): StudioTrackFxRanges {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw)
      .map(([id, ranges]) => [id, readStudioFxRanges(ranges)] as const)
      .filter(([id, ranges]) => id && Object.keys(ranges).length)
  )
}

export function flipFxCurvePoints(points: readonly StudioFxPoint[]): StudioFxPoint[] {
  if (points.length < 2) return points.map((p) => ({ ...p }))
  const reversed = [...points].reverse()
  return reversed.map((point, index) => {
    const nextBend = index < reversed.length - 1 ? reversed[index + 1].bend : undefined
    const copy: StudioFxPoint = {
      ...point,
      at: index === 0 ? 0 : index === reversed.length - 1 ? 1 : Number((1 - point.at).toFixed(4))
    }
    if (nextBend !== undefined) copy.bend = -nextBend
    else delete copy.bend
    return copy
  })
}

export function invertFxCurvePoints(
  points: readonly StudioFxPoint[],
  bipolar: boolean
): StudioFxPoint[] {
  return points.map((point) => {
    const raw = bipolar ? -point.amount : 1 - point.amount
    const amount = Number(raw.toFixed(4)) || 0
    const copy: StudioFxPoint = { ...point, amount }
    if (point.bend !== undefined) copy.bend = Number((-point.bend).toFixed(4)) || 0
    return copy
  })
}
