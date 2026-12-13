import { getTransposedKey, MAX_PITCH_SEMITONES, normalizePitchSemitones } from './keyDisplay'

export const pitchModes = ['repitch', 'slice', 'vinyl'] as const
export const pitchPresets = ['mix', 'drums', 'vocals'] as const
export type PitchMode = (typeof pitchModes)[number]
export type PitchProfile = {
  preset: (typeof pitchPresets)[number]
  formants: boolean
  slice: boolean
}
export type PitchSettings = {
  pitchSemitones: number
  masterTempo: boolean
  pitchProfile: PitchProfile
}
type TrackPitch = Partial<PitchSettings>

export function readPitchProfile(value: unknown): PitchProfile {
  const p = value && typeof value === 'object' ? value : {}
  return {
    preset: 'preset' in p && (p.preset === 'drums' || p.preset === 'vocals') ? p.preset : 'mix',
    formants: 'formants' in p && p.formants === true,
    slice: 'slice' in p && p.slice === true
  }
}

export function pitchSettings(track: Record<string, unknown> | TrackPitch): PitchSettings {
  return {
    pitchSemitones: isTrackPitch(track.pitchSemitones) ? track.pitchSemitones : 0,
    masterTempo: track.masterTempo !== false,
    pitchProfile: readPitchProfile(track.pitchProfile)
  }
}

export function validPitchSettings(value: PitchSettings) {
  const p = value?.pitchProfile
  return (
    !!p &&
    pitchPresets.includes(p.preset) &&
    typeof p.formants === 'boolean' &&
    typeof p.slice === 'boolean' &&
    typeof value.masterTempo === 'boolean' &&
    isTrackPitch(value.pitchSemitones)
  )
}

export function samePitch(a: PitchSettings, b: PitchSettings) {
  return (
    a.pitchSemitones === b.pitchSemitones &&
    a.masterTempo === b.masterTempo &&
    a.pitchProfile.preset === b.pitchProfile.preset &&
    a.pitchProfile.formants === b.pitchProfile.formants &&
    a.pitchProfile.slice === b.pitchProfile.slice
  )
}

export function pitchMode(track: TrackPitch): PitchMode {
  return track.masterTempo === false ? 'vinyl' : track.pitchProfile?.slice ? 'slice' : 'repitch'
}

export function switchPitchMode(track: TrackPitch, mode: PitchMode): PitchSettings {
  const settings = pitchSettings(track)
  settings.masterTempo = mode !== 'vinyl'
  if (mode === 'vinyl') settings.pitchSemitones = 0
  settings.pitchProfile.slice = mode === 'slice'
  return settings
}

export function isTrackPitch(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_PITCH_SEMITONES
  )
}

export function arrangementKey(track: TrackPitch & { originalKey?: string; key?: string }) {
  const key = track.originalKey || track.key || ''
  return track.pitchSemitones ? getTransposedKey(key, track.pitchSemitones, 'Camelot') : key
}

export function needsPitchProcessor(track: TrackPitch) {
  return track.masterTempo !== false || !!track.pitchSemitones
}

export function trackPitchMessage(track: TrackPitch) {
  return {
    type: 'pitch' as const,
    value: 2 ** (normalizePitchSemitones(track.pitchSemitones ?? 0) / 12),
    followTempo: track.masterTempo === false,
    ...(pitchMode(track) === 'repitch' &&
      track.pitchProfile && {
        preset: track.pitchProfile.preset,
        formants: track.pitchProfile.formants
      })
  }
}

export type PitchHarmonyChoiceLike = {
  shift: number
  key: string
  matches: readonly (string | null | undefined)[]
}

export function pickBestHarmonicPitchChoice<T extends PitchHarmonyChoiceLike>(
  choices: readonly T[],
  currentShift: number
): T | null {
  const current = choices.find((c) => c.shift === currentShift)
  const countClashes = (c: PitchHarmonyChoiceLike) =>
    c.matches.filter((m) => m === 'distant').length
  const countCompatible = (c: PitchHarmonyChoiceLike) =>
    c.matches.filter((m) => !!m && m !== 'distant').length
  const countSame = (c: PitchHarmonyChoiceLike) => c.matches.filter((m) => m === 'same').length

  const currentClashes = current ? countClashes(current) : 0
  if (current && currentClashes === 0) return null

  const candidates = choices.filter(
    (c) =>
      c.shift !== currentShift &&
      countCompatible(c) > 0 &&
      countClashes(c) < (current ? currentClashes : Infinity)
  )
  if (!candidates.length) return null

  candidates.sort(
    (a, b) =>
      countClashes(a) - countClashes(b) ||
      countSame(b) - countSame(a) ||
      countCompatible(b) - countCompatible(a) ||
      Math.abs(a.shift) - Math.abs(b.shift)
  )
  return candidates[0] ?? null
}
