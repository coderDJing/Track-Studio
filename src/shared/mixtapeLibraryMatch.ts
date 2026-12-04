import { validBarBands } from './mixtapePhraseBands'
import type { BarChroma } from './mixtapePhraseHarmony'
import type { PhraseRoles } from './mixtapePhraseRoles'
import { normalizeCamelotKey } from './keyDisplay'

export type MatchSource = {
  bpm: number
  duration: number
  phrase?: { starts: number[]; chroma: BarChroma[]; bands?: Float32Array[] }
  sourcePosition?: {
    filePath: string
    sec: number
    radius: number
    roles?: PhraseRoles
    repeatedVocal?: boolean
    hasTrackCues?: boolean
  }
}

export type LibraryMatchRequest = MatchSource & {
  alternatives?: MatchSource[]
  requestId?: string
  scanVocalEntry?: boolean
  limits?: MashupLimits
  candidates?: { filePath: string; info: Record<string, unknown> }[]
  target?: { filePath: string; info: Record<string, unknown> }
  role?: 'vocal' | 'instrumental'
  key: string
  filePath: string
}

export const vocalFrameSec = 0.125
export type LibraryMatchProgress = { requestId: string; count: number; title: string }
export function usableMatchPhrase(
  phrase: NonNullable<LibraryMatchRequest['phrase']>,
  seconds: number
) {
  return (
    Array.isArray(phrase.starts) &&
    Array.isArray(phrase.chroma) &&
    phrase.starts.length === phrase.chroma.length &&
    phrase.starts.length <= 1024 &&
    phrase.starts[0] === 0 &&
    (phrase.bands === undefined ||
      (Array.isArray(phrase.bands) &&
        phrase.bands.length === phrase.starts.length &&
        phrase.bands.every(validBarBands))) &&
    phrase.starts.every(
      (s, i) => Number.isFinite(s) && s < seconds && (!i || s > phrase.starts[i - 1])
    ) &&
    phrase.chroma.every(
      (b) =>
        b === null ||
        (b instanceof Float64Array &&
          b.length === 12 &&
          b.every((x) => Number.isFinite(x) && x >= 0 && x <= 1.000001))
    )
  )
}
export function readyMatchStems(info: Record<string, unknown>) {
  if (
    info.stemStatus !== 'ready' ||
    typeof info.stemVocalPath !== 'string' ||
    !info.stemVocalPath ||
    typeof info.stemInstPath !== 'string' ||
    !info.stemInstPath ||
    typeof info.stemBassPath !== 'string' ||
    !info.stemBassPath ||
    typeof info.stemDrumsPath !== 'string' ||
    !info.stemDrumsPath
  )
    return undefined
  return {
    vocal: info.stemVocalPath,
    inst: info.stemInstPath,
    bass: info.stemBassPath,
    drums: info.stemDrumsPath
  }
}

export type MatchPlacement = {
  sourceChoice?: number
  start: number
  bar: number
  label: string
  vocalEntry?: boolean
  indexedFit?: number
  sectionFit?: number
  placementFit?: number
  continuation?: { bars: number; remainingSec: number; until: 'outro' | 'end' }
  bpm?: number
  speed?: number
  beatFactor?: number
}
export type LibraryMatch = Omit<MatchPlacement, 'label'> & {
  stems?: ReturnType<typeof readyMatchStems>
  phrasePitchMeasured?: boolean
  artist?: string
  placements?: MatchPlacement[]
  label?: string
  filePath: string
  title: string
  key: string
  bpm: number
  shift: number
}
export type StemWindowRequest = {
  filePath: string
  start: number
  end: number
  profile?: import('./mixtapeStemProfiles').MixtapeStemProfile
}
export type LibraryBackingRequest = StemWindowRequest & {
  shift: number
  speed: number
  role?: 'vocal' | 'instrumental'
  pitchSearch?: { limit: number; starts: number[]; chroma: BarChroma[] }
  vocalEntrySec?: number
  stems?: ReturnType<typeof readyMatchStems>
  continuation?: boolean
  splitBacking?: boolean
  stereoAnalysis?: boolean
  analysis?: boolean
}
export type WindowStem = 'vocal' | 'inst' | 'bass' | 'drums'
export const WINDOW_SAMPLE_RATE = 44100
export function backingKeyShift(vocal: string, backing: string) {
  const a = normalizeCamelotKey(vocal),
    b = normalizeCamelotKey(backing)
  if (!a || !b) return null
  // Relative major/minor share a scale. Each step on the Camelot wheel is a fifth.
  const shift = (((((Number.parseInt(a) - Number.parseInt(b)) * 7) % 12) + 18) % 12) - 6
  return shift
}

export const mashupPitchLimits = [0, 1, 2, 3] as const
export const mashupSpeedLimits = [3, 6, 10] as const
export type MashupLimits = {
  pitch: (typeof mashupPitchLimits)[number]
  percent: (typeof mashupSpeedLimits)[number]
}
export const defaultMashupLimits: MashupLimits = { pitch: 2, percent: 6 }

export function matchPlaybackSpeed(
  projectBpm: number,
  sourceBpm: number,
  shift: number,
  limits?: MashupLimits
) {
  if (![sourceBpm, projectBpm].every((bpm) => Number.isFinite(bpm) && bpm > 0)) return null
  const ratio = projectBpm / sourceBpm
  if (!limits) return Math.abs(shift) <= 3 && Math.abs(Math.log2(ratio)) <= 0.18 ? ratio : null
  if (
    !mashupPitchLimits.includes(limits.pitch) ||
    !mashupSpeedLimits.includes(limits.percent) ||
    Math.abs(shift) > limits.pitch
  )
    return null
  // Tracks analysed at half/double tempo can align without stretching them an octave in time.
  const speed = [ratio, ratio / 2, ratio * 2].reduce((a, b) =>
    Math.abs(Math.log2(a)) <= Math.abs(Math.log2(b)) ? a : b
  )
  return Math.abs(speed - 1) <= limits.percent / 100 + 1e-9 ? speed : null
}
