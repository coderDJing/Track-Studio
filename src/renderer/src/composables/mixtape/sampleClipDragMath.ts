import { formatTransitionTime } from '@shared/playerTime'
import {
  SAMPLE_GAIN_MAX_DB,
  SAMPLE_GAIN_MIN_DB,
  SAMPLE_MIN_LENGTH,
  roundSampleSec,
  type MixtapeSampleClip,
  type SampleCurve
} from '@shared/mixtapeSampleClips'
import { placeSampleAt, sampleAnchorId } from './mixtapeSampleLinks'
import { sampleClipLength } from './timelineSampleClips'
import type { MixtapeTrack } from './types'

export type SampleClipDragMode = 'move' | 'left' | 'right'

export const SAMPLE_CURVE_BANDS: readonly SampleCurve[] = [
  'volume',
  'low',
  'mid',
  'high',
  'filter',
  'echo',
  'reverb'
]

export function stepSampleCurveChannel(
  current: SampleCurve | '',
  direction: -1 | 1,
  wrap = false
): SampleCurve | '' {
  const sequence: Array<SampleCurve | ''> = ['', ...SAMPLE_CURVE_BANDS]
  const idx = sequence.indexOf(current)
  const base = idx < 0 ? 0 : idx
  const nextIdx = wrap
    ? (base + direction + sequence.length) % sequence.length
    : Math.max(0, Math.min(sequence.length - 1, base + direction))
  return sequence[nextIdx]
}

export function formatSampleClipDisplayTitle(
  clip: MixtapeSampleClip,
  track: MixtapeTrack | undefined,
  formatSourceKind: (kind: MixtapeSampleClip['kind']) => string
): string {
  if (clip.externalSource || !track)
    return clip.externalSource?.label ?? clip.externalSource?.filePath.split(/[\\/]/).pop() ?? ''
  return clip.kind === 'full' ? track.title : `${track.title} · ${formatSourceKind(clip.kind)}`
}

export function stepSampleClipGainDb(currentDb: number, deltaDb: number): number {
  return Number(
    Math.max(SAMPLE_GAIN_MIN_DB, Math.min(SAMPLE_GAIN_MAX_DB, currentDb + deltaDb)).toFixed(1)
  )
}

export function stepSampleLoopQuantizeBpm(currentBpm: number, deltaBpm: number): number {
  return Number(Math.max(20, Math.min(400, currentBpm + deltaBpm)).toFixed(2))
}

export function computeSampleClipDragEdit(params: {
  clip: MixtapeSampleClip
  duration: number
  mode: SampleClipDragMode
  lane: number
  displayLane: number
  distanceX: number
  pxPerSec: number
  freeSnap: boolean
  snapSec: (sec: number) => number
  sourceStarts: ReadonlyMap<string, number>
}): MixtapeSampleClip {
  const {
    clip,
    duration,
    mode,
    lane,
    displayLane,
    distanceX,
    pxPerSec,
    freeSnap,
    snapSec,
    sourceStarts
  } = params
  const shift = distanceX / pxPerSec
  const sourceEndSec = Math.min(duration, clip.sourceEndSec)
  const length = sourceEndSec - clip.sourceStartSec
  const anchor = mode === 'right' ? clip.startSec + length : clip.startSec
  const rawTarget = anchor + shift
  const target = Math.abs(distanceX) < 2 ? anchor : freeSnap ? rawTarget : snapSec(rawTarget)
  const delta = target - anchor
  let edited: MixtapeSampleClip
  if (mode === 'left') {
    const offset = roundSampleSec(
      Math.max(
        -Math.min(clip.startSec, clip.sourceStartSec),
        Math.min(length - SAMPLE_MIN_LENGTH, delta)
      )
    )
    edited = {
      ...clip,
      startSec: roundSampleSec(clip.startSec + offset),
      sourceStartSec: roundSampleSec(clip.sourceStartSec + offset),
      sourceEndSec
    }
  } else if (mode === 'right') {
    edited = {
      ...clip,
      sourceEndSec: roundSampleSec(
        Math.max(clip.sourceStartSec + SAMPLE_MIN_LENGTH, Math.min(duration, sourceEndSec + delta))
      )
    }
  } else {
    edited = {
      ...clip,
      startSec: roundSampleSec(Math.max(0, target)),
      laneIndex: displayLane === lane ? (clip.laneIndex ?? lane) : displayLane
    }
  }
  const sourceStart = sourceStarts.get(sampleAnchorId(clip))
  if (sourceStart !== undefined && edited.startSec !== clip.startSec)
    edited = placeSampleAt(edited, edited.startSec, sourceStart)
  return edited
}

export function computeSampleClipKeyboardEdit(params: {
  clip: MixtapeSampleClip
  duration: number
  mode: SampleClipDragMode
  deltaSec: number
  deltaLane?: number
  currentLane: number
  maxLane?: number
  sourceStarts: ReadonlyMap<string, number>
}): MixtapeSampleClip | null {
  const {
    clip,
    duration,
    mode,
    deltaSec,
    deltaLane = 0,
    currentLane,
    maxLane = 9,
    sourceStarts
  } = params
  const sourceEndSec = Math.min(duration, clip.sourceEndSec)
  const length = sourceEndSec - clip.sourceStartSec
  if (length <= 0) return null
  let edited: MixtapeSampleClip
  if (mode === 'left') {
    const offset = roundSampleSec(
      Math.max(
        -Math.min(clip.startSec, clip.sourceStartSec),
        Math.min(length - SAMPLE_MIN_LENGTH, deltaSec)
      )
    )
    if (!offset) return null
    edited = {
      ...clip,
      startSec: roundSampleSec(clip.startSec + offset),
      sourceStartSec: roundSampleSec(clip.sourceStartSec + offset),
      sourceEndSec
    }
  } else if (mode === 'right') {
    const nextEnd = roundSampleSec(
      Math.max(clip.sourceStartSec + SAMPLE_MIN_LENGTH, Math.min(duration, sourceEndSec + deltaSec))
    )
    if (nextEnd === clip.sourceEndSec) return null
    edited = { ...clip, sourceEndSec: nextEnd }
  } else {
    const nextStart = roundSampleSec(Math.max(0, clip.startSec + deltaSec))
    const nextLane = Math.max(0, Math.min(maxLane, currentLane + deltaLane))
    const laneChanged = deltaLane !== 0 && nextLane !== currentLane
    if (nextStart === clip.startSec && !laneChanged) return null
    edited = {
      ...clip,
      startSec: nextStart,
      laneIndex: laneChanged ? nextLane : (clip.laneIndex ?? currentLane)
    }
  }
  const sourceStart = sourceStarts.get(sampleAnchorId(clip))
  if (sourceStart !== undefined && edited.startSec !== clip.startSec)
    edited = placeSampleAt(edited, edited.startSec, sourceStart)
  return edited
}

export function formatSampleClipDragReadout(params: {
  baseClip: MixtapeSampleClip
  draftClip: MixtapeSampleClip
  duration: number
  mode: SampleClipDragMode
  baseLane: number
  displayLane: number
}): string {
  const { baseClip, draftClip, duration, mode, baseLane, displayLane } = params
  if (mode === 'move') {
    const timeText = formatTransitionTime(draftClip.startSec)
    return displayLane !== baseLane ? `${timeText} · L${displayLane + 1}` : timeText
  }
  const nextLen = sampleClipLength(draftClip, duration)
  const prevLen = sampleClipLength(baseClip, duration)
  const diff = nextLen - prevLen
  const diffText = Math.abs(diff) >= 0.01 ? ` (${diff > 0 ? '+' : ''}${diff.toFixed(2)} s)` : ''
  return `${nextLen.toFixed(2)} s${diffText}`
}
