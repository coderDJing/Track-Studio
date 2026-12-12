import { readVstSlots, type VstSlot } from './mixtapeVst'
import {
  readSampleStudioFxRanges,
  readSampleFxBlocks,
  type SampleFxBlock,
  type StudioFxRanges
} from './mixtapeStudioTransitionFx'
import { normalizeMixtapeEnvelopeBend, interpolateMixtapeEnvelopeGain } from './mixtapeEnvelopeBend'
import { normalizeTrackCuts, type TrackCut } from './mixtapeTrackCuts'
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

export const STUDIO_SAMPLE_LANE_LIMIT = 10
export const STUDIO_INPUT_LANE = STUDIO_SAMPLE_LANE_LIMIT
export const DEFAULT_INPUT_DUCK_DB = 9
export const isStudioAudioLane = (lane: unknown): lane is number =>
  lane === STUDIO_INPUT_LANE || isSampleLaneIndex(lane)
export type SampleFadeSettings = Pick<
  MixtapeSampleClip,
  'fadeInSec' | 'fadeOutSec' | 'fadeInBend' | 'fadeOutBend'
>
export const isSampleLaneIndex = (lane: unknown): lane is number =>
  typeof lane === 'number' && Number.isInteger(lane) && lane >= 0 && lane < STUDIO_SAMPLE_LANE_LIMIT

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
  sourceCuts?: TrackCut[]
  externalSource?: {
    filePath: string
    durationSec: number
    label?: string
    chapter?: { occurrence: string; artist: string }
    pitchSemitones?: number
    backingSwap?: BackingSwap
    vocalEnding?: { originalPath: string; joinedPath: string; enabled: boolean }
    warp?: SampleWarpPoint[]
    // Only an explicitly quantized loop can have its warp regenerated from the project grid.
    quantizeBpm?: number
  }
  kind: SampleKind
  // These coordinates address the source track's displayed waveform, including loop repeats.
  sourceStartSec: number
  sourceEndSec: number
  startSec: number
  // An external sample or a clip of the outgoing song can follow the incoming song.
  // An omitted anchor with an offset means follow the original source.
  followTrackId?: string
  followOffsetSec?: number
  laneIndex?: number
  duckDb?: number
  // Absent means follow the source pitch. An explicit zero pins this copy to its original key.
  pitchSemitones?: number
  lastBeatEcho?: true
  filterPoints?: SampleVolumePoint[]
  eqPoints?: SampleEq
  volumePoints?: SampleVolumePoint[]
  effects?: SampleEffects
  studioFxRanges?: StudioFxRanges
  // Additional occurrences of the same effect. Keep the first in studioFxRanges
  // so projects with only one block per lane keep their original representation.
  studioFxBlocks?: SampleFxBlock[]
  studioVst?: VstSlot[]
  fadeInSec?: number
  fadeOutSec?: number
  fadeInBend?: number
  fadeOutBend?: number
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
type OrderPlacement = {
  order: number
  lane: number | null
  pitch?: number
  mix?: import('./mixtapeOrderMix').OrderMixState
}
export type ArrangementOrderChange = { id: string; before: OrderPlacement; after: OrderPlacement }
export type OrderClock = Omit<MixtapeArrangementSnapshot, 'entries' | 'gridPhaseOffsetSec'> & {
  gridPhaseOffsetSec?: number
}
export type ArrangementChanges = {
  timeMarkers?: import('./mixtapeStudioMarkers').StudioMarkerEdit[]
  timeCuts?: Extract<import('./mixtapeStudioEdits').StudioEdit, { kind: 'cut' }>[]
  mashupTrack?: import('./mixtapeMashupTrack').MashupTrackEdit
  mixOut?: { id: string; before: number | null; after: number | null }
  tempoPairs?: {
    before: import('./mixtapeArrangement').FreeTempoPair[]
    after: import('./mixtapeArrangement').FreeTempoPair[]
  }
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

export function sampleFadeLevel(fraction: number, bend?: number) {
  const progress = Math.min(1, Math.max(0, fraction))
  return bend
    ? interpolateMixtapeEnvelopeGain({ sec: 0, gain: 0, bend }, { sec: 1, gain: 1 }, progress)
    : progress
}
export function sampleFades(
  clip: Pick<MixtapeSampleClip, 'fadeInSec' | 'fadeOutSec' | 'fadeInBend' | 'fadeOutBend'>,
  duration: number
) {
  const left = Math.max(0, clip.fadeInSec ?? 0)
  const right = Math.max(0, clip.fadeOutSec ?? 0)
  const scale = left + right > duration ? duration / (left + right) : 1
  const fadeInSec = roundSampleSec(left * scale),
    fadeOutSec = roundSampleSec(right * scale)
  const fadeInBend = normalizeMixtapeEnvelopeBend(clip.fadeInBend).bend
  const fadeOutBend = normalizeMixtapeEnvelopeBend(clip.fadeOutBend).bend
  return {
    fadeInSec,
    fadeOutSec,
    ...(fadeInSec && fadeInBend ? { fadeInBend } : {}),
    ...(fadeOutSec && fadeOutBend ? { fadeOutBend } : {})
  }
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
        (clip.followOffsetSec !== undefined && !trackId && !clip.followTrackId) ||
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
      (clip.followTrackId !== undefined &&
        (typeof clip.followTrackId !== 'string' ||
          !clip.followTrackId.trim() ||
          clip.followOffsetSec === undefined)) ||
      (clip.followOffsetSec !== undefined && !Number.isFinite(clip.followOffsetSec)) ||
      [clip.fadeInSec, clip.fadeOutSec].some(
        (value) =>
          value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      ) ||
      typeof gainDb !== 'number' ||
      !Number.isFinite(gainDb) ||
      gainDb < SAMPLE_GAIN_MIN_DB ||
      gainDb > SAMPLE_GAIN_MAX_DB ||
      (clip.pitchSemitones !== undefined && !isTrackPitch(clip.pitchSemitones)) ||
      (clip.duckDb !== undefined &&
        (typeof clip.duckDb !== 'number' ||
          !Number.isFinite(clip.duckDb) ||
          clip.duckDb < 0 ||
          clip.duckDb > 36)) ||
      (laneIndex !== undefined && !isStudioAudioLane(laneIndex))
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
    const studioFxRanges = readSampleStudioFxRanges(clip.studioFxRanges)
    const studioFxBlocks = readSampleFxBlocks(clip.studioFxBlocks)
    const studioVst = readVstSlots(clip.studioVst)
    if (
      clip.studioVst !== undefined &&
      (!Array.isArray(clip.studioVst) || studioVst.length !== clip.studioVst.length)
    )
      continue
    const effects: SampleEffects = {}
    for (const effect of sampleEffectNames) {
      const points = readSampleEffect(clip.effects?.[effect])
      if (points.some(({ amount }) => amount > 0)) effects[effect] = points
    }
    seen.add(id)
    clips.push({
      id,
      trackId,
      ...(clip.sourceCuts?.length && { sourceCuts: normalizeTrackCuts(clip.sourceCuts) }),
      ...(media && typeof clip.replacesTrackId === 'string' && clip.replacesTrackId
        ? { replacesTrackId: clip.replacesTrackId }
        : {}),
      ...(media
        ? {
            externalSource: {
              filePath: media.filePath,
              durationSec: media.durationSec,
              ...(warp ? { warp } : {}),
              ...(warp &&
              typeof media.quantizeBpm === 'number' &&
              media.quantizeBpm >= 20 &&
              media.quantizeBpm <= 400
                ? { quantizeBpm: media.quantizeBpm }
                : {}),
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
      ...(clip.followTrackId ? { followTrackId: clip.followTrackId } : {}),
      ...(clip.followOffsetSec === undefined
        ? {}
        : { followOffsetSec: roundSampleSec(clip.followOffsetSec) }),
      ...(clip.lastBeatEcho === true ? { lastBeatEcho: true as const } : {}),
      ...(Object.keys(eqPoints).length ? { eqPoints } : {}),
      ...(filterPoints.length ? { filterPoints } : {}),
      ...(volumePoints.length ? { volumePoints } : {}),
      ...(Object.keys(studioFxRanges).length ? { studioFxRanges } : {}),
      ...(studioFxBlocks.length ? { studioFxBlocks } : {}),
      ...(studioVst.length ? { studioVst } : {}),
      ...(Object.keys(effects).length ? { effects } : {}),
      gainDb: Number(gainDb.toFixed(1)),
      ...(clip.duckDb !== undefined ? { duckDb: Number(clip.duckDb.toFixed(1)) } : {}),
      ...(clip.pitchSemitones !== undefined ? { pitchSemitones: clip.pitchSemitones } : {}),
      ...(fades.fadeInSec ? { fadeInSec: fades.fadeInSec } : {}),
      ...(fades.fadeOutSec ? { fadeOutSec: fades.fadeOutSec } : {}),
      ...(fades.fadeInBend ? { fadeInBend: fades.fadeInBend } : {}),
      ...(fades.fadeOutBend ? { fadeOutBend: fades.fadeOutBend } : {}),
      ...(laneIndex === undefined ? {} : { laneIndex })
    })
  }
  return clips
}
