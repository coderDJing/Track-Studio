import { sourceClockWithoutGaps } from './studioTimeGap'
import { freeTempoProfile } from './studioFreeTempo'
import { resolveTempoRatioByBpm } from '@renderer/composables/mixtape/beatSyncModel'
import {
  resolveMixtapeAudioBeatGridMap,
  resolveMixtapeAudioFirstBeatSec
} from '@renderer/composables/mixtape/mixtapeAudioGridBasis'
import { projectSongBeatGridMapV2ToFixedGrid } from '@shared/songBeatGridMapV2'
import { resolveStudioSourceWindow } from '@shared/mixtapeStudioSourceWindow'
import {
  type TrackTimeMap,
  type TrackTimeMapInput
} from '@renderer/composables/mixtape/trackTimeMapCore'
import { createTrackTimeMap } from '@renderer/composables/mixtape/trackTimeMapFactory'
import {
  BPM_POINT_SEC_EPSILON,
  buildFlatTrackBpmEnvelope,
  normalizeTrackBpmEnvelopePoints,
  resolveTrackBpmEnvelopeBaseValue,
  resolveTrackGridSourceBpm,
  roundTrackTempoSec
} from '@renderer/composables/mixtape/trackTempoModel'
import {
  resolveDynamicSourceBeatSpan,
  resolveDynamicSourceTimelineDurationByBpm,
  createTrackSourceBeatClock
} from '@renderer/composables/mixtape/trackTimeMapCore'
import {
  buildMixtapeMasterGridSignature,
  buildProjectedMasterGridTempoPoints,
  createMixtapeMasterGrid,
  resolveTrackTimelineDurationOnMasterGrid,
  sampleMixtapeMasterGridBpmAtSec
} from '@renderer/composables/mixtape/mixtapeMasterGrid'
import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec
} from '@renderer/composables/mixtape/mixtapeGlobalTempoState'
import { buildMixtapeTrackLoopSignature } from '@renderer/composables/mixtape/mixtapeTrackLoop'
import type {
  MixtapeTrack,
  MixtapeBpmPoint,
  SerializedTrackTempoSnapshot
} from '@renderer/composables/mixtape/types'

type TrackRuntimeTempoSnapshot = {
  track: MixtapeTrack
  durationSec: number
  baseDurationSec: number
  sourceDurationSec: number
  baseBpm: number
  gridSourceBpm: number
  originalBpm: number
  sourceBeatGridMapSignature?: string
  firstBeatSourceSec: number
  downbeatBeatOffset: number
  timeMapInput: TrackTimeMapInput
  timeMap: TrackTimeMap
  visibleGridLines: ReturnType<TrackTimeMap['buildVisibleGridLines']>
  snapCandidates: number[]
  freeTempoRanges?: SerializedTrackTempoSnapshot['freeTempoRanges']
  signature: string
}

const buildBpmEnvelopeSignature = (
  points: TrackRuntimeTempoSnapshot['timeMapInput']['controlPoints']
) =>
  points
    .map((point) => {
      const sec = Math.round((Number(point?.sec) || 0) * 1000)
      const bpm = Math.round((Number(point?.bpm) || 0) * 1000000)
      const sourceSec = Number.isFinite(Number(point?.sourceSec))
        ? Math.round(Number(point?.sourceSec) * 1000)
        : -1
      const allowOffGrid = point?.allowOffGrid === true ? 1 : 0
      return `${sec}:${bpm}:${sourceSec}:${allowOffGrid}`
    })
    .join(';')

const buildGridOverrideSignature = (snapshot: {
  durationSec: number
  baseBpm: number
  gridSourceBpm: number
  originalBpm: number
  sourceBeatGridMapSignature?: string
}) =>
  [
    Math.round(snapshot.durationSec * 1000),
    Math.round(snapshot.baseBpm * 1000000),
    Math.round(snapshot.gridSourceBpm * 1000000),
    Math.round(snapshot.originalBpm * 1000000),
    snapshot.sourceBeatGridMapSignature || ''
  ].join('|')

const buildTrackStartSignature = (track: Pick<MixtapeTrack, 'startSec'>) =>
  Math.round((Math.max(0, Number(track.startSec) || 0) || 0) * 1000)

const buildTrackLoopSignature = (
  track: Pick<MixtapeTrack, 'loopSegment' | 'loopSegments' | 'studioCuts'>
) =>
  buildMixtapeTrackLoopSignature(track.loopSegments ?? track.loopSegment) +
  JSON.stringify(track.studioCuts ?? [])

const resolveFallbackTimelineDuration = (track: MixtapeTrack, sourceDurationSec: number) => {
  const targetBpm = Number(track.bpm)
  const originalBpm = Number(track.originalBpm)
  const dynamicTimelineDuration = resolveDynamicSourceTimelineDurationByBpm({
    sourceBeatGridMap: resolveMixtapeAudioBeatGridMap(track, sourceDurationSec),
    sourceDurationSec,
    targetBpm
  })
  if (dynamicTimelineDuration !== null) return dynamicTimelineDuration
  if (
    !Number.isFinite(sourceDurationSec) ||
    sourceDurationSec <= 0 ||
    !Number.isFinite(targetBpm) ||
    targetBpm <= 0 ||
    !Number.isFinite(originalBpm) ||
    originalBpm <= 0
  ) {
    return sourceDurationSec
  }
  const ratio = resolveTempoRatioByBpm(targetBpm, originalBpm)
  if (!Number.isFinite(ratio) || ratio <= BPM_POINT_SEC_EPSILON) return sourceDurationSec
  return sourceDurationSec / ratio
}

const resolveDynamicSourceTimelineDurationOnMasterGrid = (params: {
  trackStartSec: number
  sourceBeatGridMap: MixtapeTrack['beatGridMap']
  sourceDurationSec: number
  mapSecToBeats: (sec: number) => number
  mapBeatsToSec: (beats: number) => number
}) => {
  const beatSpan = resolveDynamicSourceBeatSpan(params.sourceBeatGridMap, params.sourceDurationSec)
  if (beatSpan === null) return null
  const trackStartSec = Math.max(0, Number(params.trackStartSec) || 0)
  const startBeat = params.mapSecToBeats(trackStartSec)
  return roundTrackTempoSec(Math.max(0, params.mapBeatsToSec(startBeat + beatSpan) - trackStartSec))
}

const buildTrackTimeMapSignature = (snapshot: TrackRuntimeTempoSnapshot) =>
  snapshot.timeMapInput.mappingMode === 'masterGrid'
    ? [
        'masterGrid',
        buildMixtapeMasterGridSignature(
          snapshot.timeMapInput.masterGridPoints || [],
          Number(snapshot.timeMapInput.masterGridPhaseOffsetSec) || 0
        ),
        buildTrackStartSignature(snapshot.track),
        buildTrackLoopSignature(snapshot.track),
        JSON.stringify(snapshot.timeMapInput.studioSourceWindow ?? null),
        buildGridOverrideSignature(snapshot)
      ].join('|')
    : [
        'tempoEnvelope',
        buildBpmEnvelopeSignature(snapshot.timeMapInput.controlPoints),
        buildTrackLoopSignature(snapshot.track),
        buildGridOverrideSignature(snapshot)
      ].join('|')

export const serializeTrackRuntimeTempoSnapshot = (
  snapshot: TrackRuntimeTempoSnapshot
): SerializedTrackTempoSnapshot => ({
  signature: snapshot.track.mixOutSec
    ? snapshot.signature + '|out:' + snapshot.track.mixOutSec
    : snapshot.signature,
  freeTempoRanges: snapshot.freeTempoRanges,
  mixOutSec: snapshot.track.mixOutSec,
  localCuts: snapshot.timeMapInput.localCuts,
  studioSourceWindow: snapshot.timeMapInput.studioSourceWindow,
  durationSec: snapshot.durationSec,
  baseDurationSec: snapshot.baseDurationSec,
  sourceDurationSec: snapshot.sourceDurationSec,
  baseBpm: snapshot.baseBpm,
  gridSourceBpm: snapshot.gridSourceBpm,
  originalBpm: snapshot.originalBpm,
  firstBeatSourceSec: snapshot.firstBeatSourceSec,
  beatSourceSec: snapshot.timeMapInput.beatSourceSec,
  downbeatBeatOffset: snapshot.downbeatBeatOffset,
  sourceBeatGridMap: snapshot.timeMapInput.sourceBeatGridMap ?? undefined,
  mappingMode: snapshot.timeMapInput.mappingMode,
  trackStartSec: snapshot.timeMapInput.trackStartSec,
  masterGridFallbackBpm: snapshot.timeMapInput.masterGridFallbackBpm,
  masterGridPhaseOffsetSec: snapshot.timeMapInput.masterGridPhaseOffsetSec,
  masterGridPoints: Array.isArray(snapshot.timeMapInput.masterGridPoints)
    ? snapshot.timeMapInput.masterGridPoints.map((point) => ({
        sec: Number(point.sec),
        bpm: Number(point.bpm)
      }))
    : undefined,
  loopSegments: Array.isArray(snapshot.timeMapInput.loopSegments)
    ? snapshot.timeMapInput.loopSegments.map((segment) => ({
        startSec: Number(segment.startSec),
        endSec: Number(segment.endSec),
        repeatCount: Number(segment.repeatCount)
      }))
    : undefined,
  loopSegment: snapshot.timeMapInput.loopSegment
    ? {
        startSec: Number(snapshot.timeMapInput.loopSegment.startSec),
        endSec: Number(snapshot.timeMapInput.loopSegment.endSec),
        repeatCount: Number(snapshot.timeMapInput.loopSegment.repeatCount)
      }
    : undefined,
  controlPoints: snapshot.timeMapInput.controlPoints.map((point) => ({
    sec: Number(point.sec),
    bpm: Number(point.bpm),
    sourceSec:
      Number.isFinite(Number(point.sourceSec)) && Number(point.sourceSec) >= 0
        ? Number(point.sourceSec)
        : undefined,
    allowOffGrid: point.allowOffGrid === true ? true : undefined
  }))
})

export const buildTrackRuntimeTempoSnapshot = (params: {
  track: MixtapeTrack
  sourceDurationSec: number
  durationSec?: number
  rawPoints?: unknown
  zoom?: number
  previewClock?: Pick<
    import('./types').MixtapeProjectBpmEnvelopeSnapshot,
    'bpmEnvelope' | 'gridPhaseOffsetSec' | 'freeTempoPairs'
  >
}) => {
  const track = params.track
  const sourceDurationSec = Math.max(0, Number(params.sourceDurationSec) || 0)
  const fallbackTrackBpm = resolveTrackBpmEnvelopeBaseValue(track)
  const sourceBeatGridMap = resolveMixtapeAudioBeatGridMap(track, sourceDurationSec)
  const sourceBeatGridProjection = projectSongBeatGridMapV2ToFixedGrid(sourceBeatGridMap)
  const gridSourceBpm = sourceBeatGridProjection?.bpm ?? resolveTrackGridSourceBpm(track)
  const originalBpm =
    Number(track.originalBpm) || Number(track.gridBaseBpm) || Number(track.bpm) || fallbackTrackBpm
  const hasExplicitRawPoints = params.rawPoints !== undefined && params.rawPoints !== null
  const independent = freeTempoProfile(track, params.previewClock)
  const savedPoints = sourceClockWithoutGaps(
    independent?.points ?? params.previewClock?.bpmEnvelope ?? mixtapeGlobalTempoEnvelope.value,
    track.startSec ?? 0,
    track.studioCuts
  )
  const sourceWindow = resolveStudioSourceWindow(track.studioSourceWindow, sourceDurationSec)
  const cropped = sourceWindow.startSec > 0 || sourceWindow.endSec < sourceDurationSec
  const points =
    cropped && savedPoints.length < 2
      ? buildFlatTrackBpmEnvelope(Math.max(1, sourceDurationSec), fallbackTrackBpm)
      : savedPoints
  const phase = params.previewClock
    ? (params.previewClock.gridPhaseOffsetSec ?? 0)
    : mixtapeGlobalTempoPhaseOffsetSec.value
  const trackStartSec = Math.max(0, Number(track.startSec) || 0)
  const beatSourceSec = 60 / Math.max(1, gridSourceBpm)
  const masterGrid =
    (!hasExplicitRawPoints || cropped) && points.length >= 2
      ? createMixtapeMasterGrid({
          points,
          phaseOffsetSec: phase,
          fallbackBpm: Number(points[0]?.bpm) || Number(track.bpm) || fallbackTrackBpm
        })
      : null
  const sourceClock = cropped
    ? createTrackSourceBeatClock(sourceBeatGridMap, sourceDurationSec, beatSourceSec)
    : null
  const croppedDurationSec =
    masterGrid && sourceClock
      ? roundTrackTempoSec(
          masterGrid.mapBeatsToSec(
            masterGrid.mapSecToBeats(trackStartSec) +
              sourceClock.beatAt(sourceWindow.endSec) -
              sourceClock.beatAt(sourceWindow.startSec)
          ) - trackStartSec
        )
      : undefined
  const dynamicMasterGridDurationSec =
    masterGrid && sourceBeatGridMap && croppedDurationSec === undefined
      ? resolveDynamicSourceTimelineDurationOnMasterGrid({
          trackStartSec,
          sourceBeatGridMap,
          sourceDurationSec,
          mapBeatsToSec: masterGrid.mapBeatsToSec,
          mapSecToBeats: masterGrid.mapSecToBeats
        })
      : null
  const baseDurationSec =
    croppedDurationSec ??
    (!track.mixOutSec &&
    !track.studioCuts?.length &&
    typeof params.durationSec === 'number' &&
    Number.isFinite(params.durationSec) &&
    params.durationSec > 0
      ? Math.max(0, params.durationSec)
      : masterGrid
        ? (dynamicMasterGridDurationSec ??
          resolveTrackTimelineDurationOnMasterGrid({
            grid: masterGrid,
            trackStartSec,
            sourceDurationSec,
            beatSourceSec
          }))
        : resolveFallbackTimelineDuration(track, sourceDurationSec))
  const baseBpm = masterGrid
    ? sampleMixtapeMasterGridBpmAtSec(points, trackStartSec, fallbackTrackBpm)
    : fallbackTrackBpm
  const controlPoints = masterGrid
    ? normalizeTrackBpmEnvelopePoints(
        buildProjectedMasterGridTempoPoints({
          points: points,
          trackStartSec,
          durationSec: baseDurationSec,
          fallbackBpm: baseBpm
        }),
        baseDurationSec,
        baseBpm
      )
    : params.rawPoints !== undefined && params.rawPoints !== null
      ? normalizeTrackBpmEnvelopePoints(params.rawPoints, baseDurationSec, baseBpm)
      : buildFlatTrackBpmEnvelope(baseDurationSec, baseBpm)
  const normalizedLoopSegments =
    Array.isArray(track.loopSegments) && track.loopSegments.length
      ? track.loopSegments
      : track.loopSegment
        ? [track.loopSegment]
        : undefined
  const timeMapInput: TrackTimeMapInput = {
    controlPoints,
    durationSec: baseDurationSec,
    sourceDurationSec,
    originalBpm,
    fallbackBpm: baseBpm,
    firstBeatSourceSec: resolveMixtapeAudioFirstBeatSec(track),
    beatSourceSec,
    sourceBeatGridMap,
    studioSourceWindow: cropped ? track.studioSourceWindow : undefined,
    downbeatBeatOffset: sourceBeatGridProjection?.downbeatBeatOffset ?? 0,
    loopSegments: normalizedLoopSegments,
    loopSegment: normalizedLoopSegments?.[0],
    mappingMode: masterGrid ? 'masterGrid' : 'tempoEnvelope',
    trackStartSec: trackStartSec,
    masterGridFallbackBpm: masterGrid ? masterGrid.tailBpm : undefined,
    masterGridPhaseOffsetSec: masterGrid ? phase : undefined,
    masterGridPoints: masterGrid ? points : undefined
  }
  if (track.studioCuts?.length) {
    const base = createTrackTimeMap({
      ...timeMapInput,
      loopSegments: undefined,
      loopSegment: undefined
    })
    timeMapInput.localCuts = track.studioCuts.map((c) => ({
      ...c,
      startSec: base.mapSourceToLocal(c.startSec),
      endSec: base.mapSourceToLocal(c.endSec)
    }))
  }
  const timeMap = createTrackTimeMap(timeMapInput)
  const visibleGridLines = timeMap.buildVisibleGridLines(Number(params.zoom) || 0)
  const snapshot: TrackRuntimeTempoSnapshot = {
    track,
    durationSec: timeMap.durationSec,
    baseDurationSec,
    sourceDurationSec,
    baseBpm,
    gridSourceBpm,
    originalBpm,
    sourceBeatGridMapSignature: sourceBeatGridMap?.signature,
    firstBeatSourceSec: timeMapInput.firstBeatSourceSec,
    downbeatBeatOffset: sourceBeatGridProjection?.downbeatBeatOffset ?? 0,
    timeMapInput,
    timeMap,
    visibleGridLines,
    snapCandidates: visibleGridLines.map((line) => line.sec),
    freeTempoRanges: independent?.ranges,
    signature: ''
  }
  snapshot.signature = buildTrackTimeMapSignature(snapshot)
  return snapshot
}
