import { isPersonalPreset, type PersonalPreset } from './studioPersonalPresets'
import type { FxLibraryItem } from './studioFxLibrary'
import { initialEffect } from '@shared/mixtapeStudioInitialFx'
import { studioMixStyles, type StudioMixStyle } from './studioMixStyle'
import { finalOutroStart, studioSourceSections } from './studioSourceSections'
import {
  resolveMixtapeAudioBeatGridMap,
  resolveMixtapeAudioFirstBeatSec
} from './mixtapeAudioGridBasis'
import { createTrackSourceBeatClock } from './trackTimeMapCore'
import { resolveTrackGridSourceBpm, roundTrackTempoSec as round } from './trackTempoModel'
import type { MixtapeTrack } from './types'

export const mixPointModes = ['overlap', 'bars', 'position', 'structure'] as const
export const mixInTargets = ['afterIntro', 'firstBuild', 'firstDrop', 'firstGroove'] as const
export const mixOutTargets = ['outro', 'lastDrop', 'lastBreak', 'lastBuild'] as const
export const mixLengths = [0, 2, 4, 8, 16, 32] as const
export type StudioMixSettings = {
  style: StudioMixStyle
  personal?: PersonalPreset
  fx?: FxLibraryItem
  useFxLength?: boolean
  usePersonalFx?: boolean
  mode: (typeof mixPointModes)[number]
  bars: number
  skipHead: number
  skipTail: number
  fromStart: number
  fromEnd: number
  mixIn: (typeof mixInTargets)[number]
  mixOut: (typeof mixOutTargets)[number]
}
export const defaultMixSettings: StudioMixSettings = {
  style: 'bassSwap',
  mode: 'overlap',
  bars: 0,
  skipHead: 0,
  skipTail: 0,
  fromStart: 2,
  fromEnd: 2,
  mixIn: 'afterIntro',
  mixOut: 'outro'
}
// A preset can specify a whole-bar transition. Sub-bar gestures stretch
// inside the selected overlap, so they cannot shift the next downbeat.
export function mixFxBars(fx?: FxLibraryItem) {
  if (!fx) return 0
  const bars = fx.beats / 4
  return Number.isInteger(bars) && bars >= 1 && bars <= 32 ? bars : 0
}
export function mixPresetBars(settings: StudioMixSettings) {
  return mixFxBars(settings.fx) || settings.personal?.bars || 0
}
export function mixEffects(settings: StudioMixSettings) {
  return settings.usePersonalFx && settings.personal?.fx ? settings.personal.fx : settings.fx
}
export function validMixSettings(value: StudioMixSettings) {
  const count = (n: number, min: number) => Number.isSafeInteger(n) && n >= min && n <= 128
  return (
    !!value &&
    studioMixStyles.includes(value.style) &&
    (value.personal === undefined || isPersonalPreset(value.personal)) &&
    (value.usePersonalFx === undefined || typeof value.usePersonalFx === 'boolean') &&
    (value.useFxLength === undefined || typeof value.useFxLength === 'boolean') &&
    (value.fx === undefined ||
      (!!initialEffect(value.fx) &&
        typeof value.fx.name === 'string' &&
        ['starter', 'saved', 'favorite'].includes(value.fx.source) &&
        Number.isFinite(value.fx.beats) &&
        value.fx.beats > 0 &&
        value.fx.beats <= 1000000)) &&
    mixPointModes.includes(value.mode) &&
    mixLengths.some((n) => n === value.bars) &&
    mixInTargets.includes(value.mixIn) &&
    mixOutTargets.includes(value.mixOut) &&
    (value.mode !== 'bars' || (count(value.skipHead, 0) && count(value.skipTail, 0))) &&
    (value.mode !== 'position' || (count(value.fromStart, 1) && count(value.fromEnd, 1)))
  )
}
export const mixSettingsKey = 'frkb_mixtape_mix_points_v1'
export function readMixSettings(): StudioMixSettings | undefined {
  if (typeof localStorage === 'undefined') return
  try {
    const raw = localStorage.getItem(mixSettingsKey)
    if (!raw) return
    const value = JSON.parse(raw)
    if (validMixSettings(value)) return value
  } catch {
    return
  }
}
export function mixSource(track: MixtapeTrack, duration: number) {
  const map = resolveMixtapeAudioBeatGridMap(track, duration)
  const first = map ? resolveMixtapeAudioFirstBeatSec(track) : 0
  return {
    duration,
    first: first >= 0 && first < duration ? first : 0,
    clock: createTrackSourceBeatClock(map, duration, 60 / resolveTrackGridSourceBpm(track)),
    sections: studioSourceSections(track.studioSongStructure, track.studioPhrases)
  }
}
type Source = ReturnType<typeof mixSource>
function intro(sections: Source['sections']) {
  const index = sections.findIndex((s) => s.role === 'intro')
  if (index < 0) return
  let i = index
  while (sections[i + 1]?.role === 'intro' && sections[i + 1].startSec <= sections[i].endSec + 0.01)
    i++
  return { start: sections[index].startSec, end: sections[i].endSec }
}
function anchors(a: Source, b: Source, settings: StudioMixSettings) {
  const head = intro(b.sections)
  const tail = finalOutroStart(a.sections)
  if (settings.mode === 'overlap')
    return { out: tail, into: head && Math.max(b.first, head.start), until: head?.end }
  if (settings.mode === 'position')
    return {
      out: a.sections.at(-settings.fromEnd)?.startSec,
      into: b.sections[settings.fromStart - 1]?.startSec
    }
  const outRole = (
    { lastDrop: 'drop', lastBreak: 'breakdown', lastBuild: 'build', outro: 'outro' } as const
  )[settings.mixOut]
  const inRole = (
    { firstDrop: 'drop', firstGroove: 'groove', firstBuild: 'build', afterIntro: 'intro' } as const
  )[settings.mixIn]
  const out =
    settings.mixOut === 'outro'
      ? tail
      : [...a.sections].reverse().find((s) => s.role === outRole)?.startSec
  const into =
    settings.mixIn === 'afterIntro'
      ? head?.end
      : b.sections.find((s) => s.role === inRole)?.startSec
  return { out, into }
}
export type MixBasis =
  'overlap' | 'bars' | 'position' | 'structure' | 'noData' | 'short' | 'missing'
export type StudioJoin = {
  basis: MixBasis
  bars: number
  out: number
  into: number
  end: number
  outLabel?: string
  inLabel?: string
}
// Both anchors are source positions at the same instant: the first beat of the blend.
// Use the source beat clocks, not seconds, so a tempo ramp cannot change its bar count.
export function chooseStudioJoin(
  a: Source,
  b: Source,
  settings: StudioMixSettings
): StudioJoin | undefined {
  if (!validMixSettings(settings) || !(a.duration > 0 && b.duration > 0)) return
  const { mode } = settings
  const ac = a.clock,
    bc = b.clock
  const last = ac.beatAt(a.duration)
  const first = ac.beatAt(a.first)
  let basis: MixBasis = mode
  const points = anchors(a, b, settings)
  if (mode !== 'bars') {
    if (!a.sections.length || !b.sections.length) basis = 'noData'
    else if (points.out === undefined || points.into === undefined)
      basis = mode === 'overlap' ? 'short' : 'missing'
  }
  const anchored = basis === mode && mode !== 'bars'
  const into = anchored
    ? points.into!
    : bc.timeAt(bc.beatAt(b.first) + (mode === 'bars' ? settings.skipHead * 4 : 0))
  const available = bc.beatAt(b.duration) - bc.beatAt(into)
  const tail =
    first +
    Math.floor((last - first + 0.0001) / 4) * 4 -
    (mode === 'bars' ? settings.skipTail * 4 : 0)
  let bars =
    (settings.useFxLength && mixPresetBars(settings)) || (basis === 'short' ? 2 : settings.bars)
  if (!bars) {
    const headLimit =
      anchored && points.until !== undefined ? bc.beatAt(points.until) - bc.beatAt(into) : 32
    const outLimit = anchored ? last - ac.beatAt(points.out!) : tail - first - 4
    const room = Math.min(headLimit, outLimit, available - 4)
    bars = [16, 8, 4, 2].find((n) => room + 0.001 >= n * 4) ?? 2
  }
  // An explicit phrase must remain the first beat of the transition.
  // Only the automatic overlap may expand earlier for a long fixed blend.
  if (anchored && mode !== 'overlap' && ac.beatAt(points.out!) + bars * 4 > last + 0.001) return
  const outBeat = anchored ? Math.min(ac.beatAt(points.out!), last - bars * 4) : tail - bars * 4
  if (available + 0.001 < bars * 4 || outBeat < first + 4 - 0.001 || into < 0 || into >= b.duration)
    return
  const out = round(ac.timeAt(outBeat)),
    end = round(Math.min(a.duration, ac.timeAt(outBeat + bars * 4)))
  if (!Number.isFinite(out + into + end) || out < 0 || end <= out) return
  const name = (s: Source, time: number) =>
    s.sections.find((p) => time >= p.startSec - 0.0001 && time < p.endSec - 0.0001)?.label
  return {
    basis,
    bars,
    out,
    into: round(into),
    end,
    outLabel: name(a, out),
    inLabel: name(b, into)
  }
}
