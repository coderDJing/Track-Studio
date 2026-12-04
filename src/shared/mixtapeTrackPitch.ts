import { getTransposedKey, MAX_PITCH_SEMITONES, normalizePitchSemitones } from './keyDisplay'

type TrackPitch = { pitchSemitones?: number; masterTempo?: boolean }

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
    followTempo: track.masterTempo === false
  }
}
