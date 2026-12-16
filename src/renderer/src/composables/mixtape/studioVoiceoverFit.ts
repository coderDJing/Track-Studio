import {
  DEFAULT_INPUT_DUCK_DB,
  SAMPLE_MIN_LENGTH,
  STUDIO_INPUT_LANE,
  readMixtapeSampleClips,
  roundSampleSec,
  type ArrangementChanges,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { planArrangementMove } from './arrangementMove'
import { studioTrackPhrases } from './studioTrackPhrases'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import type { MixtapeTrack } from './types'

export type VoiceoverAutoFitTrackRow = {
  track: MixtapeTrack
  laneIndex: number
  startSec: number
  positionLockIds?: string[]
}

export type VoiceoverAutoFitInput = {
  clipId: string
  rows: readonly VoiceoverAutoFitTrackRow[]
  clips: readonly MixtapeSampleClip[]
  rawClips: readonly MixtapeSampleClip[]
  durationOf: (track: MixtapeTrack) => number
  sourceDurationOf?: (track: MixtapeTrack) => number
  snapSec?: (sec: number) => number
  introDurationOf?: (track: MixtapeTrack) => number
}

export type VoiceoverAutoFitPlan = {
  change: ArrangementChanges
  pushedSec: number
  duckDb: number
  promotedToInputLane: boolean
  nextTrackId: string | null
  voiceStartSec: number
  voiceEndSec: number
}

export function resolveVoiceoverIntroDurationSec(
  track: MixtapeTrack,
  sourceDurationSec: number
): number {
  const phrases = studioTrackPhrases(track, sourceDurationSec)
  const first = phrases.find((phrase) => phrase.passage === 0 && phrase.start <= 0.5)
  if (!first) return 0
  const label = String(first.label ?? '')
    .trim()
    .toLowerCase()
  const isIntro = first.kind === 'intro' || label.startsWith('intro')
  if (!isIntro || first.end - first.start < 0.5) return 0
  return roundSampleSec(first.end)
}

export function planVoiceoverAutoFit(input: VoiceoverAutoFitInput): VoiceoverAutoFitPlan | null {
  const { clipId, rows, clips, rawClips, durationOf, sourceDurationOf, snapSec, introDurationOf } =
    input
  const clip = clips.find((item) => item.id === clipId)
  const rawClip = rawClips.find((item) => item.id === clipId)
  if (!clip || !rawClip) return null

  const sourceTrack = rows.find((row) => row.track.id === clip.trackId)?.track
  const trackDuration =
    clip.externalSource?.durationSec ??
    (sourceTrack ? sampleSourceDuration(sourceTrack, durationOf, clip) : 0)
  const clipLength = sampleClipLength(clip, trackDuration)
  if (!(clipLength >= SAMPLE_MIN_LENGTH)) return null

  const vStart = roundSampleSec(clip.startSec)
  const vEnd = roundSampleSec(vStart + clipLength)
  const duckDb = (rawClip.duckDb ?? 0) > 0 ? rawClip.duckDb! : DEFAULT_INPUT_DUCK_DB
  const promotedToInputLane = rawClip.laneIndex !== STUDIO_INPUT_LANE

  const candidate: MixtapeSampleClip = {
    ...rawClip,
    startSec: vStart,
    laneIndex: STUDIO_INPUT_LANE,
    duckDb
  }
  delete candidate.followTrackId
  delete candidate.followOffsetSec

  const afterVoice = readMixtapeSampleClips([candidate])[0]
  if (!afterVoice) return null
  const normalizedBefore = readMixtapeSampleClips([rawClip])[0] ?? rawClip
  const voiceChanged = JSON.stringify(normalizedBefore) !== JSON.stringify(afterVoice)

  const orderedRows = [...rows].sort(
    (a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder
  )
  const backingEnds = orderedRows
    .filter((row) => row.startSec <= vStart + 0.05)
    .map((row) => row.startSec + Math.max(0, durationOf(row.track)))
    .filter((end) => end > vStart + 0.05)
  const outgoingEnd = backingEnds.length ? Math.max(...backingEnds) : null
  const nextRow = orderedRows.find((row) => row.startSec > vStart + 0.05) ?? null

  let arrangementChange: ArrangementChanges = { positions: [], samples: [] }
  let pushedSec = 0

  if (nextRow) {
    let targetCueSec = snapSec ? snapSec(vEnd) : vEnd
    if (targetCueSec < vEnd - 0.15 && snapSec) {
      const stepped = snapSec(vEnd + (vEnd - targetCueSec) + 0.01)
      targetCueSec = stepped >= vEnd - 0.15 ? stepped : vEnd
    }
    targetCueSec = roundSampleSec(Math.max(vStart + SAMPLE_MIN_LENGTH, targetCueSec))

    const resolveIntro =
      introDurationOf ??
      ((track: MixtapeTrack) =>
        resolveVoiceoverIntroDurationSec(
          track,
          sourceDurationOf ? sourceDurationOf(track) : durationOf(track)
        ))
    const introSec = Math.max(0, resolveIntro(nextRow.track))

    let idealStart = introSec >= 0.5 ? roundSampleSec(targetCueSec - introSec) : targetCueSec
    idealStart = Math.max(nextRow.startSec, vStart, idealStart)
    if (outgoingEnd !== null) {
      const maxBedStart = roundSampleSec(Math.max(nextRow.startSec, outgoingEnd - 0.25))
      idealStart = Math.min(idealStart, maxBedStart)
    }

    const rawDelta = roundSampleSec(idealStart - nextRow.startSec)
    if (rawDelta > 0.01) {
      const spans = orderedRows.map((row) => ({
        id: row.track.id,
        lane: row.laneIndex,
        start: row.startSec,
        duration: Math.max(SAMPLE_MIN_LENGTH, durationOf(row.track)),
        positionLockIds: row.positionLockIds
      }))
      const otherClips = clips.filter((item) => item.id !== clipId)
      const otherRaw = rawClips.filter((item) => item.id !== clipId)
      const move = planArrangementMove(
        spans,
        otherClips,
        otherRaw,
        new Set([nextRow.track.id]),
        nextRow.startSec,
        true
      )
      arrangementChange = move.change(rawDelta)
      const movedNext = arrangementChange.positions.find((pos) => pos.id === nextRow.track.id)
      pushedSec = movedNext ? roundSampleSec(movedNext.after - movedNext.before) : 0
    }
  }

  const samples = [
    ...(voiceChanged ? [{ id: clip.id, before: rawClip, after: afterVoice }] : []),
    ...arrangementChange.samples
  ]
  if (!arrangementChange.positions.length && !samples.length) return null

  return {
    change: {
      positions: arrangementChange.positions,
      samples
    },
    pushedSec,
    duckDb: afterVoice.duckDb ?? DEFAULT_INPUT_DUCK_DB,
    promotedToInputLane,
    nextTrackId: pushedSec > 0 && nextRow ? nextRow.track.id : null,
    voiceStartSec: vStart,
    voiceEndSec: vEnd
  }
}
