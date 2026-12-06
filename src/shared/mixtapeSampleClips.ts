import { readBackingSwap, type BackingSwap } from './mixtapeBackingSwap'
import {
  isCurrentRendererWindowsPathPlatform,
  isWindowsPathPlatform,
  normalizeFilePathForComparison
} from './filePathComparison'
import { isTrackPitch } from './mixtapeTrackPitch'
import { readSampleWarp, type SampleWarpPoint } from './mixtapeSampleWarp'
import type { MixtapeArrangementSnapshot } from './mixtapeArrangement'
import type { AutomationChange } from './mixtapeTransitionMove'
import { readSampleVolume, type SampleVolumePoint } from './mixtapeSampleVolume'
import {
  readSampleEffect,
  sampleEffectNames,
  type SampleEffectName,
  type SampleEffects
} from './mixtapeSampleEffect'

export const SAMPLE_MIN_LENGTH = 0.05
export const SAMPLE_GAIN_MIN_DB = -36
export const SAMPLE_GAIN_MAX_DB = 12

export const SAMPLE_STEM_GROUPS = {
  vocal: ['vocal'],
  drums: ['drums'],
  bass: ['bass'],
  inst: ['inst'],
  instrumental: ['drums', 'bass', 'inst'],
  rhythm: ['drums', 'bass']
} as const

export const sampleEqBands = ['low', 'mid', 'high'] as const
export type SampleEqBand = (typeof sampleEqBands)[number]
export type SampleCurve = 'volume' | 'filter' | SampleEqBand | SampleEffectName
export type SampleEq = Partial<Record<SampleEqBand, SampleVolumePoint[]>>

export type SampleKind = 'full' | keyof typeof SAMPLE_STEM_GROUPS
export type MixtapeSampleClip = {
  id: string
  trackId: string
  replacesTrackId?: string
  externalSource?: {
    filePath: string
    durationSec: number
    label?: string
    chapter?: { occurrence: string; artist: string }
    pitchSemitones?: number
    backingSwap?: BackingSwap
    vocalEnding?: { originalPath: string; joinedPath: string; enabled: boolean }
    warp?: SampleWarpPoint[]
  }
  kind: SampleKind
  // These coordinates address the source track's displayed waveform, including loop repeats.
  sourceStartSec: number
  sourceEndSec: number
  startSec: number
  // Present only while the sample follows its source track on the timeline.
  followOffsetSec?: number
  laneIndex?: number
  lastBeatEcho?: true
  filterPoints?: SampleVolumePoint[]
  eqPoints?: SampleEq
  volumePoints?: SampleVolumePoint[]
  effects?: SampleEffects
  fadeInSec?: number
  fadeOutSec?: number
  gainDb: number
}

export type ArrangementPositionChange = {
  id: string
  before: number
  after: number
  beforeImplicit?: true
  afterImplicit?: true
}
export type ArrangementSampleChange = {
  id: string
  before: MixtapeSampleClip | null
  after: MixtapeSampleClip | null
}
type OrderPlacement = { order: number; lane: number | null; pitch?: number }
export type ArrangementOrderChange = { id: string; before: OrderPlacement; after: OrderPlacement }
export type OrderClock = Omit<MixtapeArrangementSnapshot, 'entries' | 'gridPhaseOffsetSec'> & {
  gridPhaseOffsetSec?: number
}
export type ArrangementChanges = {
  mashupTrack?: import('./mixtapeMashupTrack').MashupTrackEdit
  mixOut?: { id: string; before: number | null; after: number | null }
  orderClock?: { before: OrderClock; after: OrderClock }
  order?: ArrangementOrderChange[]
  positions: ArrangementPositionChange[]
  samples: ArrangementSampleChange[]
  transition?: {
    layout: { id: string; startSec: number; implicitStart?: true; locks: string[] }[]
    automation: AutomationChange[]
  }
}

export const roundSampleSec = (sec: number) => Number(sec.toFixed(4))

export function sampleFades(
  clip: Pick<MixtapeSampleClip, 'fadeInSec' | 'fadeOutSec'>,
  duration: number
) {
  const left = Math.max(0, clip.fadeInSec ?? 0)
  const right = Math.max(0, clip.fadeOutSec ?? 0)
  const scale = left + right > duration ? duration / (left + right) : 1
  return { fadeInSec: roundSampleSec(left * scale), fadeOutSec: roundSampleSec(right * scale) }
}

export function readMixtapeSampleClips(value: unknown): MixtapeSampleClip[] {
  if (!Array.isArray(value)) return []
  const caseInsensitive =
    isCurrentRendererWindowsPathPlatform() ||
    (typeof process !== 'undefined' && isWindowsPathPlatform(process.platform))
  const seen = new Set<string>()
  const clips: MixtapeSampleClip[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const clip = raw as Partial<MixtapeSampleClip>
    const { id, trackId, kind, sourceStartSec, sourceEndSec, startSec, gainDb, laneIndex } = clip
    const media = clip.externalSource
    const backingSwap = media?.backingSwap && readBackingSwap(media.backingSwap, media.durationSec)
    if (media?.backingSwap !== undefined && !backingSwap) continue
    const ending = media?.vocalEnding
    const vocalEnding =
      ending &&
      typeof ending.originalPath === 'string' &&
      ending.originalPath.trim() &&
      typeof ending.joinedPath === 'string' &&
      ending.joinedPath.trim() &&
      typeof ending.enabled === 'boolean' &&
      typeof media.filePath === 'string' &&
      normalizeFilePathForComparison(media.filePath, caseInsensitive) ===
        normalizeFilePathForComparison(
          ending.enabled ? ending.joinedPath : ending.originalPath,
          caseInsensitive
        )
        ? {
            originalPath: ending.originalPath,
            joinedPath: ending.joinedPath,
            enabled: ending.enabled
          }
        : undefined
    const warp = media?.warp && readSampleWarp(media.warp, media.durationSec)
    if (media?.warp !== undefined && !warp) continue
    if (media?.pitchSemitones !== undefined && !isTrackPitch(media.pitchSemitones)) continue
    if (
      media !== undefined &&
      (!media ||
        typeof media.filePath !== 'string' ||
        !media.filePath.trim() ||
        !Number.isFinite(media.durationSec) ||
        media.durationSec < SAMPLE_MIN_LENGTH ||
        kind !== 'full' ||
        (trackId !== '' && trackId !== clip.replacesTrackId) ||
        (clip.followOffsetSec !== undefined && !trackId) ||
        Number(sourceEndSec) > roundSampleSec(media.durationSec))
    )
      continue
    if (
      typeof id !== 'string' ||
      !id ||
      seen.has(id) ||
      typeof trackId !== 'string' ||
      (!trackId && !media) ||
      (kind !== 'full' && (typeof kind !== 'string' || !Object.hasOwn(SAMPLE_STEM_GROUPS, kind))) ||
      typeof sourceStartSec !== 'number' ||
      !Number.isFinite(sourceStartSec) ||
      sourceStartSec < 0 ||
      typeof sourceEndSec !== 'number' ||
      !Number.isFinite(sourceEndSec) ||
      roundSampleSec(sourceEndSec - sourceStartSec) < SAMPLE_MIN_LENGTH ||
      typeof startSec !== 'number' ||
      !Number.isFinite(startSec) ||
      startSec < 0 ||
      (clip.followOffsetSec !== undefined && !Number.isFinite(clip.followOffsetSec)) ||
      [clip.fadeInSec, clip.fadeOutSec].some(
        (value) =>
          value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      ) ||
      typeof gainDb !== 'number' ||
      !Number.isFinite(gainDb) ||
      gainDb < SAMPLE_GAIN_MIN_DB ||
      gainDb > SAMPLE_GAIN_MAX_DB ||
      (laneIndex !== undefined &&
        (typeof laneIndex !== 'number' ||
          !Number.isInteger(laneIndex) ||
          laneIndex < 0 ||
          laneIndex > 3))
    )
      continue
    const fades = sampleFades(clip, sourceEndSec - sourceStartSec)
    const volumePoints = readSampleVolume(clip.volumePoints)
    const filterPoints = readSampleVolume(clip.filterPoints)
    const eqPoints: SampleEq = {}
    for (const band of sampleEqBands) {
      const points = readSampleVolume(clip.eqPoints?.[band])
      if (points.length) eqPoints[band] = points
    }
    const effects: SampleEffects = {}
    for (const effect of sampleEffectNames) {
      const points = readSampleEffect(clip.effects?.[effect])
      if (points.some(({ amount }) => amount > 0)) effects[effect] = points
    }
    seen.add(id)
    clips.push({
      id,
      trackId,
      ...(media && typeof clip.replacesTrackId === 'string' && clip.replacesTrackId
        ? { replacesTrackId: clip.replacesTrackId }
        : {}),
      ...(media
        ? {
            externalSource: {
              filePath: media.filePath,
              durationSec: media.durationSec,
              ...(warp ? { warp } : {}),
              ...(backingSwap && { backingSwap }),
              ...(vocalEnding && { vocalEnding }),
              ...(media.pitchSemitones ? { pitchSemitones: media.pitchSemitones } : {}),
              ...(typeof media.chapter?.occurrence === 'string' &&
              media.chapter.occurrence &&
              typeof media.chapter.artist === 'string'
                ? {
                    chapter: { occurrence: media.chapter.occurrence, artist: media.chapter.artist }
                  }
                : {}),
              ...(typeof media.label === 'string' && media.label.trim()
                ? { label: media.label.trim().slice(0, 512) }
                : {})
            }
          }
        : {}),
      kind,
      sourceStartSec: roundSampleSec(sourceStartSec),
      sourceEndSec: roundSampleSec(sourceEndSec),
      startSec: roundSampleSec(startSec),
      ...(clip.followOffsetSec === undefined
        ? {}
        : { followOffsetSec: roundSampleSec(clip.followOffsetSec) }),
      ...(clip.lastBeatEcho === true ? { lastBeatEcho: true as const } : {}),
      ...(Object.keys(eqPoints).length ? { eqPoints } : {}),
      ...(filterPoints.length ? { filterPoints } : {}),
      ...(volumePoints.length ? { volumePoints } : {}),
      ...(Object.keys(effects).length ? { effects } : {}),
      gainDb: Number(gainDb.toFixed(1)),
      ...(fades.fadeInSec ? { fadeInSec: fades.fadeInSec } : {}),
      ...(fades.fadeOutSec ? { fadeOutSec: fades.fadeOutSec } : {}),
      ...(laneIndex === undefined ? {} : { laneIndex })
    })
  }
  return clips
}
