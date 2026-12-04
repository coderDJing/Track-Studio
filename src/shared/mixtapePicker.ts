import { normalizeCamelotKey, isHarmonicMixCompatible } from './keyDisplay'
import { foldSongSearchText, normalizeSongSearchText } from './songSearchText'

export type MixtapePickerTrack = {
  filePath: string
  fileName: string
  title: string
  artist: string
  genre: string
  duration: string
  key: string
  bpm?: number
  energy?: number
  playlistId: string
  playlistPath: string
}

export type PickerSort = 'fit' | 'title' | 'artist' | 'bpm' | 'key' | 'energy' | 'duration'

function pickerKeyCompatibility(previous: string, key: string): number | null {
  if (!key || !previous) return null
  if (key === previous) return 1
  if (isHarmonicMixCompatible(previous, key)) return 0.9
  const step = (parseInt(key, 10) - parseInt(previous, 10) + 12) % 12
  const distance = Math.min(step, 12 - step)
  if (key.slice(-1) !== previous.slice(-1)) return distance === 1 ? 0.5 : 0
  if (step === 2 || step === 7) return 0.6
  return distance === 2 ? 0.4 : 0
}

export function pickerFit(
  track: { bpm?: number; key?: string },
  last?: { bpm?: number; key?: string }
) {
  const key = normalizeCamelotKey(track.key || '')
  const previous = normalizeCamelotKey(last?.key || '')
  const harmonic = pickerKeyCompatibility(previous, key)
  const bpm = track.bpm ?? 0
  const tailBpm = last?.bpm ?? 0
  const delta =
    bpm > 0 && Number.isFinite(bpm) && tailBpm > 0 && Number.isFinite(tailBpm)
      ? ((bpm - tailBpm) * 100) / tailBpm
      : null
  const difference = Math.abs(delta ?? Infinity)
  const fits = (harmonic ?? 0) >= 0.8 && difference <= 6 + 1e-8
  return {
    fits,
    close: !fits && (harmonic ?? 0) >= 0.5 && difference <= 9 + 1e-8,
    harmonic,
    delta,
    score: delta === null ? -Infinity : (harmonic ?? 0) * 10 - Math.min(difference, 20) / 10
  }
}

export const pickerSearchText = (value: string) =>
  foldSongSearchText(normalizeSongSearchText(value))

export function pickerOrderValue(track: MixtapePickerTrack, sort: Exclude<PickerSort, 'fit'>) {
  if (sort === 'duration')
    return track.duration.split(':').reduce((sec, part) => sec * 60 + Number(part || 0), 0)
  if (sort === 'key') return normalizeCamelotKey(track.key).padStart(3, '0')
  return track[sort] ?? -1
}
