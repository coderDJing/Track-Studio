import { hasStemRangeEdits } from '@shared/mixtapeVocalOnly'
import type { SampleExport } from './mixtapeStreamRender'
import { type MixtapeStemProfile } from '@shared/mixtapeStemProfiles'
import { trackPumpPoints, type PumpPoint } from './timelineRhythmFx'
import type { RhythmRange } from '@shared/mixtapeRhythmFx'
import { prepareAuditionStems } from './timelineStemWindows'
import type { FilterOut } from '@shared/mixtapeFilterOut'
import { positionLinkedSamples } from './mixtapeSampleLinks'
import { externalSampleAudio } from './externalSampleAudio'
import { planInputDucking, type DuckWindow } from './studioInputDucking'
import type { MixtapeSampleClip, SampleFadeSettings } from '@shared/mixtapeSampleClips'
import type { EchoOut } from '@shared/mixtapeEchoOut'
import { resolveTrackEchoTiming } from './timelineBeatNavigation'
import { echoEntries } from './timelineEchoOut'
import {
  buildSampleWaveform,
  projectSampleClip,
  sampleTrackSources,
  samplePlaybackEntries
} from './timelineSampleClips'
import { waveformSources, splitSampleWaveform } from './studioSampleViews'
import { analyzeVocalSample } from './vocalSampleAnalysis'
import type { VocalAnalysis } from '@shared/mixtapeVocalTimbre'
import { resolveTransportEntryPlaybackRate } from './timelineTransportPlaybackRate'
import { RendererFilePathMap, RendererFilePathSet } from '@renderer/utils/filePathComparison'
import type { Ref } from 'vue'
import { hasStudioStemAutomation } from './mixtapeStudioStem'
import {
  planStudioTransitionFx,
  withStudioFxTail,
  type StudioFxWindow
} from './studioTransitionFxPlan'
import { canPlayHtmlAudio, toPreviewUrl } from '@renderer/pages/modules/songPlayer/webAudioPlayer'
import { t } from '@renderer/utils/translate'
import { createTrackTimeMapFromSnapshotPayload } from '@renderer/composables/mixtape/trackTimeMapFactory'
import {
  normalizeBeatOffset as normalizeBeatOffsetByGrid,
  resolveBeatSecByBpm,
  resolveGridAnchorSec
} from '@renderer/composables/mixtape/beatSyncModel'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  MIXTAPE_STEM_SEGMENT_PARAMS
} from '@renderer/composables/mixtape/gainEnvelope'
import { resolveMixtapeAudioBeatGridMap } from '@renderer/composables/mixtape/mixtapeAudioGridBasis'
import {
  buildTrackRuntimeTempoSnapshot,
  serializeTrackRuntimeTempoSnapshot
} from '@renderer/composables/mixtape/trackRuntimeTempoSnapshot'
import {
  buildMixtapeTrackLoopSections,
  normalizeMixtapeTrackLoopSegment
} from '@renderer/composables/mixtape/mixtapeTrackLoop'
import {
  buildTransportPlaybackSequence,
  type TransportPlaybackSequence
} from '@renderer/composables/mixtape/timelineTransportPlaybackSequence'
import {
  buildTransportDynamicTempoSegments,
  type TransportDynamicTempoSegment
} from '@renderer/composables/mixtape/timelineTransportDynamicTempoSegments'
import { normalizeVolumeMuteSegments } from '@renderer/composables/mixtape/volumeMuteSegments'
import type {
  MixtapeEnvelopeParamId,
  MixtapeGainPoint,
  MixtapeMuteSegment,
  MixtapeStemStatus,
  SerializedTrackTempoSnapshot,
  MixtapeTrack
} from '@renderer/composables/mixtape/types'

type TimelineSequentialLayoutEntry = {
  track: MixtapeTrack
  startSec: number
  startX: number
}

type TimelineTransportAudioDataCtx = {
  tracks: Ref<MixtapeTrack[]>
  sampleClips?: Readonly<Ref<MixtapeSampleClip[]>>
  isSampleMuted?: (id: string) => boolean
  playheadSec: Ref<number>
  normalizedRenderZoom: Ref<number>
  timelineLayout: Ref<{ totalWidth: number }>
  resolveRenderPxPerSec: (zoom: number) => number
  buildSequentialLayoutForZoom: (zoom: number) => {
    layout: TimelineSequentialLayoutEntry[]
  }
  resolveTimelineSecByX: (x: number, pxPerSec: number) => number
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackTempoRatio: (track: MixtapeTrack, targetBpm?: number) => number
  resolveTrackFirstBeatSeconds: (track: MixtapeTrack, bpm?: number) => number
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackStartSec: (track: MixtapeTrack) => number
  resolveTrackMixEnvelope: (
    track: MixtapeTrack,
    duration: number,
    param: MixtapeEnvelopeParamId
  ) => MixtapeGainPoint[]
  resolveMixEnvelopeParams: () => MixtapeEnvelopeParamId[]
  resolveEntryEnvelopeValue: (entry: TransportEntry, param: TransportStemId, sec: number) => number
  resolveStemIdsForMode: () => TransportStemId[]
  resolveTrackStemFilePath: (track: MixtapeTrack, stemId: TransportStemId) => string
  isStemMixMode: () => boolean
  normalizeMixtapeStemStatus: (value: unknown) => MixtapeStemStatus
  ensureTransportAudioContext: (sampleRate?: number) => AudioContext
  transportPreloading: Ref<boolean>
  transportPreloadDone: Ref<number>
  transportPreloadTotal: Ref<number>
  transportPreloadFailed: Ref<number>
  resolveTransportPriorityTrackLimit?: () => number
}

export type TransportStemId = 'vocal' | 'inst' | 'bass' | 'drums'

export type TransportAudioRef = {
  filePath: string
  decodeMode: 'browser' | 'ipc'
  audioBuffer: AudioBuffer | null
}

export type TransportStemAudioRef = {
  stemId: TransportStemId
  filePath: string
  decodeMode: 'browser' | 'ipc'
  audioBuffer: AudioBuffer | null
}

type PreloadAudioRef = TransportAudioRef | TransportStemAudioRef

export type TransportEntry = SampleFadeSettings & {
  ducking?: DuckWindow[]
  studioVst?: MixtapeTrack['studioVst']
  sampleVstOffset?: (elapsed: number) => number
  sampleVstLanes?: (
    chain: NonNullable<MixtapeTrack['studioVst']>
  ) => NonNullable<MixtapeTrack['studioVst']>
  studioFx?: StudioFxWindow[]
  rangeEq?: boolean
  rangeStems?: boolean
  studioStem?: boolean
  originalOnly?: boolean
  windowOrigin?: number
  windowSource?: string
  exitRender?: { kind: 'roll' | 'brake' | 'reverb'; beat: number }
  exitControlSec?: number
  echoTap?: { sourceId: string; level: number }
  pumpPoints?: PumpPoint[]
  riserRanges?: RhythmRange[]
  filterOuts?: FilterOut[]
  echoOuts?: EchoOut[]
  sampleFilter?: MixtapeSampleClip['filterPoints']
  sampleEq?: MixtapeSampleClip['eqPoints']
  sampleVolume?: MixtapeSampleClip['volumePoints']
  sampleEffects?: MixtapeSampleClip['effects']
  effectTailSec?: number
  studioGain?: number
  channelControls?: import('@shared/mixtapeStudioMaster').TrackChannel
  replacementRanges?: { start: number; end: number }[]
  sampleClip?: true
  sampleFadeDuration?: number
  sampleFadeOffset?: number
  trackId: string
  filePath: string
  startSec: number
  bpm: number
  originalBpm: number
  tempoSnapshot: SerializedTrackTempoSnapshot
  beatSec: number
  firstBeatSec: number
  downbeatBeatOffset: number
  pitchSemitones?: number
  pitchProfile?: MixtapeTrack['pitchProfile']
  masterTempo: boolean
  syncAnchorSec: number
  sourceDuration: number
  sourceOffsetSec: number
  sourceSegmentDuration: number
  duration: number
  trackDuration: number
  localStartSec: number
  baseLocalStartSec: number
  tempoRatio: number
  mixEnvelopes: Partial<Record<MixtapeEnvelopeParamId, MixtapeGainPoint[]>>
  previewTrack?: MixtapeTrack
  mixEnvelopeSources: Partial<Record<MixtapeEnvelopeParamId, MixtapeGainPoint[] | undefined>>
  volumeMuteSegments: MixtapeMuteSegment[]
  volumeMuteSegmentsSource?: MixtapeMuteSegment[]
  dynamicTempoSegments?: TransportDynamicTempoSegment[]
  playbackSequence?: TransportPlaybackSequence
  audioRef?: TransportAudioRef
  stemAudioById?: Partial<Record<TransportStemId, TransportStemAudioRef>>
}

const TRANSPORT_PRELOAD_PRIORITY_TRACK_LIMIT = 3

const normalizePcmData = (pcmData: unknown): Float32Array => {
  if (!pcmData) return new Float32Array(0)
  if (pcmData instanceof Float32Array) return pcmData
  if (pcmData instanceof ArrayBuffer) return new Float32Array(pcmData)
  if (ArrayBuffer.isView(pcmData)) {
    const view = pcmData as ArrayBufferView
    return new Float32Array(view.buffer, view.byteOffset, Math.floor(view.byteLength / 4))
  }
  return new Float32Array(0)
}

const fillAudioBufferFromInterleavedPcm = (
  buffer: AudioBuffer,
  pcmData: Float32Array,
  channels: number,
  frameCount: number
) => {
  if (channels <= 1) {
    buffer.getChannelData(0).set(pcmData.subarray(0, frameCount))
    return
  }

  if (channels === 2) {
    const left = buffer.getChannelData(0)
    const right = buffer.getChannelData(1)
    let readIndex = 0
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      left[frameIndex] = pcmData[readIndex]
      right[frameIndex] = pcmData[readIndex + 1]
      readIndex += 2
    }
    return
  }

  for (let channelIndex = 0; channelIndex < channels; channelIndex += 1) {
    const channelData = buffer.getChannelData(channelIndex)
    let readIndex = channelIndex
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      channelData[frameIndex] = pcmData[readIndex]
      readIndex += channels
    }
  }
}

const clampNumber = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

const normalizeBeatOffset = (value: unknown, interval: number) => {
  return normalizeBeatOffsetByGrid(value, interval)
}

export const createTimelineTransportAudioDataModule = (ctx: TimelineTransportAudioDataCtx) => {
  const transportDecodedBufferCache = new RendererFilePathMap<AudioBuffer>()
  const transportDecodeInflight = new RendererFilePathMap<Promise<AudioBuffer>>()
  let transportPreloadVersion = 0
  let transportPreloadTimer: ReturnType<typeof setTimeout> | null = null

  const resolveTrackDurationByBpm = (track: MixtapeTrack, targetBpm: number) => {
    const sourceDuration = ctx.resolveTrackSourceDurationSeconds(track)
    if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) return 0
    const tempoRatio = ctx.resolveTrackTempoRatio(track, targetBpm)
    if (!Number.isFinite(tempoRatio) || tempoRatio <= 0) return sourceDuration
    return sourceDuration / Math.max(0.01, tempoRatio)
  }

  const remapVolumeMuteSegmentsForBpm = (track: MixtapeTrack, targetBpm: number) => {
    const sourceDuration = ctx.resolveTrackDurationSeconds(track)
    const targetDuration = resolveTrackDurationByBpm(track, targetBpm)
    const sourceSegments = normalizeVolumeMuteSegments(track.volumeMuteSegments, sourceDuration)
    if (!sourceSegments.length) return [] as MixtapeMuteSegment[]
    const sourceBpm = Number(track.bpm)
    const sourceBeatSec = resolveBeatSecByBpm(sourceBpm)
    const targetBeatSec = resolveBeatSecByBpm(targetBpm)
    if (
      !Number.isFinite(sourceBeatSec) ||
      !sourceBeatSec ||
      !Number.isFinite(targetBeatSec) ||
      !targetBeatSec ||
      !targetDuration
    ) {
      return normalizeVolumeMuteSegments(sourceSegments, targetDuration || sourceDuration)
    }
    const sourceFirstBeatSec = ctx.resolveTrackFirstBeatSeconds(track, sourceBpm)
    const targetFirstBeatSec = ctx.resolveTrackFirstBeatSeconds(track, targetBpm)
    const beatSnapEpsilon = 0.0005
    const remapped = sourceSegments
      .map((segment) => {
        const startBeatRaw = (segment.startSec - sourceFirstBeatSec) / sourceBeatSec
        const endBeatRaw = (segment.endSec - sourceFirstBeatSec) / sourceBeatSec
        const startBeatNearest = Math.round(startBeatRaw)
        const endBeatNearest = Math.round(endBeatRaw)
        const startBeat =
          Math.abs(startBeatRaw - startBeatNearest) <= beatSnapEpsilon
            ? startBeatNearest
            : startBeatRaw
        const endBeat =
          Math.abs(endBeatRaw - endBeatNearest) <= beatSnapEpsilon ? endBeatNearest : endBeatRaw
        const remappedStart = clampNumber(
          targetFirstBeatSec + startBeat * targetBeatSec,
          0,
          targetDuration
        )
        const remappedEnd = clampNumber(
          targetFirstBeatSec + endBeat * targetBeatSec,
          0,
          targetDuration
        )
        if (remappedEnd - remappedStart <= 0.0001) return null
        return {
          startSec: Number(remappedStart.toFixed(4)),
          endSec: Number(remappedEnd.toFixed(4))
        }
      })
      .filter((segment): segment is MixtapeMuteSegment => segment !== null)
    return normalizeVolumeMuteSegments(remapped, targetDuration)
  }

  const readTransportBufferCache = (filePath: string): AudioBuffer | null => {
    const key = String(filePath || '').trim()
    if (!key) return null
    const cached = transportDecodedBufferCache.get(key) || null
    if (!cached) return null
    transportDecodedBufferCache.delete(key)
    transportDecodedBufferCache.set(key, cached)
    return cached
  }

  const writeTransportBufferCache = (filePath: string, buffer: AudioBuffer) => {
    const key = String(filePath || '').trim()
    if (!key || !buffer) return
    if (transportDecodedBufferCache.has(key)) {
      transportDecodedBufferCache.delete(key)
    }
    transportDecodedBufferCache.set(key, buffer)
  }

  const clearTransportPreloadTimer = () => {
    if (!transportPreloadTimer) return
    clearTimeout(transportPreloadTimer)
    transportPreloadTimer = null
  }

  const resetTransportPreloadProgress = () => {
    ctx.transportPreloadTotal.value = 0
    ctx.transportPreloadDone.value = 0
    ctx.transportPreloadFailed.value = 0
  }

  const resolveTransportPreloadConcurrencyCap = () => {
    const logicalCpuCount =
      typeof navigator !== 'undefined' ? Math.max(1, Number(navigator.hardwareConcurrency) || 1) : 4
    return logicalCpuCount >= 16
      ? 8
      : logicalCpuCount >= 12
        ? 6
        : logicalCpuCount >= 8
          ? 5
          : logicalCpuCount >= 4
            ? 4
            : 3
  }

  const cancelTransportPreload = () => {
    transportPreloadVersion += 1
    ctx.transportPreloading.value = false
    clearTransportPreloadTimer()
  }

  const buildTransportEntriesInternal = (
    splitLoopSections: boolean,
    trackIds?: ReadonlySet<string>,
    previewSample?: MixtapeSampleClip[],
    windowPreview = false,
    positions?: ReadonlyMap<string, number>,
    exportProfile?: MixtapeStemProfile,
    trackOverrides?: ReadonlyMap<string, MixtapeTrack>
  ) => {
    const pxPerSec = Math.max(0.0001, ctx.resolveRenderPxPerSec(ctx.normalizedRenderZoom.value))
    const snapshot = ctx.buildSequentialLayoutForZoom(ctx.normalizedRenderZoom.value)
    const startSecById = new Map<string, number>()
    for (const item of snapshot.layout) {
      const layoutStartSec = Number(item.startSec)
      startSecById.set(
        item.track.id,
        Number.isFinite(layoutStartSec)
          ? layoutStartSec
          : ctx.resolveTimelineSecByX(item.startX, pxPerSec)
      )
    }
    let missingDurationCount = 0
    let stemNotReadyCount = 0
    let missingStemAssetCount = 0
    const positionOf = (track: MixtapeTrack) =>
      positions?.get(track.id) ?? startSecById.get(track.id) ?? ctx.resolveTrackStartSec(track)
    const transitionFx = planStudioTransitionFx(
      ctx.tracks.value,
      ctx.resolveTrackDurationSeconds,
      ctx.resolveTrackSourceDurationSeconds,
      positionOf,
      trackOverrides
    )
    const useStemMode = ctx.isStemMixMode() || (!!exportProfile && !!trackIds)
    const entries: TransportEntry[] = []
    const savedSamples = ctx.sampleClips?.value ?? []
    const samples = positions ? positionLinkedSamples(savedSamples, positions) : savedSamples
    const candidates = previewSample
      ? [
          ...samples.filter((saved) => !previewSample.some(({ id }) => id === saved.id)),
          ...previewSample
        ]
      : samples
    const selectedSamples = trackIds
      ? candidates.filter((clip) => trackIds.has(`sample:${clip.id}`))
      : samples
    const sources = sampleTrackSources(ctx.tracks.value, selectedSamples, trackOverrides, trackIds)
    for (const { track: saved, main, clips } of sources) {
      const track = positions?.has(saved.id)
        ? { ...saved, startSec: positions.get(saved.id) }
        : saved
      const rangeStems = hasStemRangeEdits(track)
      const studioStem = hasStudioStemAutomation(track)
      const studioFx = transitionFx.get(track.id)
      const splitTrackLoops = splitLoopSections && !studioFx
      const trackUsesStems = useStemMode || rangeStems || studioStem
      const stemStatus = ctx.normalizeMixtapeStemStatus(track.stemStatus)
      const stemReadyForPlayback = stemStatus === 'ready'
      const needsTrackStems =
        (studioStem || (useStemMode && !rangeStems)) &&
        (!trackIds || trackIds.has(track.id) || clips.some((clip) => clip.kind !== 'full'))
      if (needsTrackStems && !stemReadyForPlayback && !track.fileMissing) {
        stemNotReadyCount += 1
      }
      const filePath = String(track.filePath || '').trim()
      if (!filePath || track.fileMissing) continue
      const sourceDuration = ctx.resolveTrackSourceDurationSeconds(track)
      if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) {
        missingDurationCount += 1
        continue
      }
      const bpm = Number(track.bpm)
      const originalBpm = Number(track.originalBpm) || bpm
      const runtimeTempoSnapshot = buildTrackRuntimeTempoSnapshot({
        track,
        sourceDurationSec: sourceDuration
      })
      const tempoSnapshot = serializeTrackRuntimeTempoSnapshot(runtimeTempoSnapshot)
      const playSourceDuration = tempoSnapshot.studioSourceWindow
        ? (tempoSnapshot.studioSourceWindow.endSec ?? sourceDuration) -
          tempoSnapshot.studioSourceWindow.startSec
        : sourceDuration
      const beatSec = resolveBeatSecByBpm(bpm)
      const tempoRatio =
        playSourceDuration > 0
          ? playSourceDuration / Math.max(0.01, runtimeTempoSnapshot.baseDurationSec)
          : 1
      const trackDuration = tempoSnapshot.durationSec
      const firstBeatSec = runtimeTempoSnapshot.timeMap.mapSourceToLocal(
        runtimeTempoSnapshot.firstBeatSourceSec
      )
      const downbeatBeatOffset = normalizeBeatOffset(track.downbeatBeatOffset, 4)
      const masterTempo = track.masterTempo !== false
      const trackStartSec = positionOf(track)
      const gridLines = runtimeTempoSnapshot.timeMap.buildVisibleGridLines(Number.POSITIVE_INFINITY)
      const visibleDownbeatLines = gridLines.filter((line) => line.level === 'downbeat')
      const pumpPoints = trackPumpPoints(track, runtimeTempoSnapshot, gridLines)
      const params = ctx.resolveMixEnvelopeParams()
      const activeParams = studioStem
        ? [...new Set([...params, ...MIXTAPE_STEM_SEGMENT_PARAMS])]
        : params
      const mixEnvelopes = activeParams.reduce(
        (acc, param) => {
          acc[param] = ctx.resolveTrackMixEnvelope(track, tempoSnapshot.baseDurationSec, param)
          return acc
        },
        {} as Partial<Record<MixtapeEnvelopeParamId, MixtapeGainPoint[]>>
      )
      const mixEnvelopeSources = activeParams.reduce(
        (acc, param) => {
          const envelopeField = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
          acc[param] = track[envelopeField]
          return acc
        },
        {} as Partial<Record<MixtapeEnvelopeParamId, MixtapeGainPoint[] | undefined>>
      )
      const volumeMuteSegmentsSource = track.volumeMuteSegments
      const volumeMuteSegments = normalizeVolumeMuteSegments(
        volumeMuteSegmentsSource,
        tempoSnapshot.baseDurationSec
      )
      const decodeMode: 'browser' | 'ipc' = canPlayHtmlAudio(filePath) ? 'browser' : 'ipc'
      const audioRef = {
        filePath,
        decodeMode,
        audioBuffer: null
      }
      const stemIds = ctx.resolveStemIdsForMode()
      let stemAudioById: Partial<Record<TransportStemId, TransportStemAudioRef>> | undefined
      if ((trackUsesStems || clips.length > 0) && stemReadyForPlayback) {
        const nextStemAudioById: Partial<Record<TransportStemId, TransportStemAudioRef>> = {}
        let stemAssetsMissing = false
        for (const stemId of stemIds) {
          const stemFilePath = ctx.resolveTrackStemFilePath(track, stemId)
          if (!stemFilePath) {
            if (needsTrackStems) missingStemAssetCount += 1
            stemAssetsMissing = true
            break
          }
          nextStemAudioById[stemId] = {
            stemId,
            filePath: stemFilePath,
            decodeMode: canPlayHtmlAudio(stemFilePath) ? 'browser' : 'ipc',
            audioBuffer: null
          }
        }
        if (!stemAssetsMissing) {
          stemAudioById = nextStemAudioById
        }
      }
      const windowSource =
        !studioStem && (rangeStems || (useStemMode && windowPreview)) && !stemAudioById
          ? filePath
          : undefined
      if (windowSource) {
        stemAudioById = {}
        for (const stemId of stemIds)
          stemAudioById[stemId] = {
            stemId,
            filePath: windowSource,
            decodeMode: 'browser',
            audioBuffer: null
          }
      }
      const loopValue =
        Array.isArray(track.loopSegments) && track.loopSegments.length
          ? track.loopSegments
          : normalizeMixtapeTrackLoopSegment(track.loopSegment, tempoSnapshot.baseDurationSec)
      const baseTimeMap = createTrackTimeMapFromSnapshotPayload({
        ...tempoSnapshot,
        durationSec: tempoSnapshot.baseDurationSec,
        localCuts: undefined,
        loopSegments: undefined,
        loopSegment: undefined
      })
      const playbackSequence = buildTransportPlaybackSequence({
        baseDurationSec: tempoSnapshot.baseDurationSec,
        loopSegments: Array.isArray(loopValue) ? loopValue : undefined,
        loopSegment: Array.isArray(loopValue) ? undefined : loopValue,
        localCuts: tempoSnapshot.localCuts,
        mapBaseLocalToSource: (localSec: number) => baseTimeMap.mapLocalToSource(localSec)
      })
      const dynamicTempoSegments = buildTransportDynamicTempoSegments({
        sourceBeatGridMap: resolveMixtapeAudioBeatGridMap(track, sourceDuration),
        sourceDurationSec: sourceDuration,
        trackStartSec,
        playbackSequence,
        mapSourceToBaseLocal: (sourceSec: number) => baseTimeMap.mapSourceToLocal(sourceSec)
      })
      const resolveSegmentTempoRatio = (localSec: number) =>
        resolveTransportEntryPlaybackRate(
          { tempoSnapshot, dynamicTempoSegments, tempoRatio, originalBpm },
          localSec
        )
      const sectionList = splitTrackLoops
        ? buildMixtapeTrackLoopSections(
            tempoSnapshot.baseDurationSec,
            loopValue,
            tempoSnapshot.localCuts
          )
        : [
            {
              key: 'track',
              loopKey: null,
              kind: 'head' as const,
              displayStartSec: 0,
              displayEndSec: trackDuration,
              baseStartSec: 0,
              baseEndSec: tempoSnapshot.baseDurationSec,
              repeatIndex: 0
            }
          ]
      const trackEntries: TransportEntry[] = []
      for (const section of sectionList) {
        const duration = Number((section.displayEndSec - section.displayStartSec).toFixed(4))
        if (!Number.isFinite(duration) || duration <= 0.0001) continue
        const localStartSec = splitTrackLoops ? Number(section.displayStartSec.toFixed(4)) : 0
        const sourceOffsetSec = Number(
          (splitTrackLoops
            ? baseTimeMap.mapLocalToSource(section.baseStartSec)
            : playbackSequence.segments[0]?.sourceStartSec || 0
          ).toFixed(4)
        )
        const sourceSegmentDuration = splitTrackLoops
          ? Math.max(
              0,
              Number(
                (baseTimeMap.mapLocalToSource(section.baseEndSec) - sourceOffsetSec).toFixed(4)
              )
            )
          : playbackSequence.totalPlanSec
        const firstDownbeatLine =
          visibleDownbeatLines.find(
            (line) =>
              line.sec >= (splitTrackLoops ? section.displayStartSec : 0) - 0.0001 &&
              line.sec < (splitTrackLoops ? section.displayEndSec : trackDuration) - 0.0001
          ) || null
        const startSec = Number(
          (trackStartSec + (splitTrackLoops ? section.displayStartSec : 0)).toFixed(4)
        )
        const syncAnchorSec =
          typeof firstDownbeatLine?.sec === 'number'
            ? Number((trackStartSec + firstDownbeatLine.sec).toFixed(4))
            : resolveGridAnchorSec({
                startSec,
                firstBeatSec: Math.max(0, firstBeatSec - (splitTrackLoops ? localStartSec : 0)),
                beatSec,
                downbeatBeatOffset
              })
        trackEntries.push({
          trackId: track.id,
          rangeStems,
          studioStem,
          studioFx,
          studioVst: track.studioVst,
          rangeEq: rangeStems && !useStemMode && !studioStem,
          windowSource,
          echoOuts: resolveTrackEchoTiming(
            track,
            trackStartSec,
            ctx.resolveTrackSourceDurationSeconds
          ).filter((r) => useStemMode || r.kind !== 'vocalEcho'),
          pumpPoints,
          riserRanges: track.riserRanges,
          filterOuts: track.filterOuts,
          filePath,
          startSec,
          bpm,
          originalBpm,
          tempoSnapshot,
          beatSec,
          firstBeatSec,
          downbeatBeatOffset,
          pitchSemitones: track.pitchSemitones,
          pitchProfile: track.pitchProfile,
          masterTempo,
          syncAnchorSec,
          sourceDuration,
          sourceOffsetSec,
          sourceSegmentDuration,
          duration,
          trackDuration,
          localStartSec,
          baseLocalStartSec: splitTrackLoops ? Number(section.baseStartSec.toFixed(4)) : 0,
          tempoRatio: Math.max(0.25, Math.min(4, resolveSegmentTempoRatio(localStartSec))),
          mixEnvelopes,
          mixEnvelopeSources,
          previewTrack: trackOverrides?.get(track.id),
          volumeMuteSegments,
          volumeMuteSegmentsSource,
          dynamicTempoSegments: dynamicTempoSegments.length ? dynamicTempoSegments : undefined,
          playbackSequence: splitTrackLoops ? undefined : playbackSequence,
          audioRef,
          stemAudioById: trackUsesStems ? stemAudioById : undefined
        })
      }
      if (main && (!trackIds || trackIds.has(track.id))) {
        const replacementRanges = samples
          .filter((c) => c.replacesTrackId === track.id)
          .map((c) => ({ start: c.startSec, end: c.startSec + c.sourceEndSec - c.sourceStartSec }))
        if (replacementRanges.length) {
          for (const entry of trackEntries) entry.replacementRanges = replacementRanges
        }
        const cut = track.mixOutSec
        const audible =
          cut === undefined
            ? trackEntries
            : trackEntries
                .filter((e) => e.localStartSec < cut)
                .map((e) => ({
                  ...e,
                  duration: Math.min(e.duration, cut - e.localStartSec)
                }))
        entries.push(
          ...audible.map((entry) =>
            withStudioFxTail(entry, cut === undefined ? Infinity : trackStartSec + cut)
          )
        )
        if (track.echoOuts?.length && trackEntries.length)
          entries.push(
            ...echoEntries(
              {
                ...trackEntries[0],
                playbackSequence,
                studioFx: undefined,
                effectTailSec: undefined
              },
              trackStartSec,
              resolveTrackEchoTiming(track, trackStartSec, ctx.resolveTrackSourceDurationSeconds)
            )
              .filter((e) => cut === undefined || e.startSec < trackStartSec + cut)
              .map((e) =>
                cut === undefined
                  ? e
                  : { ...e, duration: Math.min(e.duration, trackStartSec + cut - e.startSec) }
              )
          )
      }
      if (clips.length && trackEntries.length) {
        const source = { ...trackEntries[0], playbackSequence, stemAudioById }
        for (const clip of clips) {
          const entry = projectSampleClip(clip, source, useStemMode)
          if (entry) entries.push(...samplePlaybackEntries(clip, entry, track.bpm))
        }
      }
    }
    for (const clip of selectedSamples) {
      const external = externalSampleAudio(clip, useStemMode, canPlayHtmlAudio, !!exportProfile)
      if (external) entries.push(...samplePlaybackEntries(clip, external.sample))
    }
    planInputDucking(entries, selectedSamples, ctx.isSampleMuted)
    entries.sort((a, b) => a.startSec - b.startSec)
    return {
      entries,
      decodeFailedCount: 0,
      missingDurationCount,
      stemNotReadyCount,
      missingStemAssetCount
    }
  }

  const buildTransportEntries = (exportProfile?: MixtapeStemProfile, sample?: SampleExport) =>
    buildTransportEntriesInternal(
      !sample,
      sample && new Set([`sample:${sample.id}`]),
      sample?.clip && [sample.clip],
      !!exportProfile,
      undefined,
      exportProfile
    )

  const buildTransportPlaybackEntries = (
    trackIds?: ReadonlySet<string>,
    previewSample?: MixtapeSampleClip[],
    windowPreview = false,
    positions?: ReadonlyMap<string, number>,
    trackOverrides?: ReadonlyMap<string, MixtapeTrack>
  ) =>
    buildTransportEntriesInternal(
      false,
      trackIds,
      previewSample,
      windowPreview,
      positions,
      undefined,
      trackOverrides
    )

  const decodeBrowser = async (filePath: string): Promise<AudioBuffer> => {
    const url = toPreviewUrl(filePath)
    const response = await fetch(url)
    if (!response.ok)
      throw new Error(t('mixtape.transportFetchFailed', { status: response.status }))
    const arrayBuffer = await response.arrayBuffer()
    if (!arrayBuffer.byteLength) throw new Error(t('mixtape.transportFetchEmpty'))
    const audioCtx = ctx.ensureTransportAudioContext()
    return await audioCtx.decodeAudioData(arrayBuffer)
  }

  const decodeIpc = async (filePath: string): Promise<AudioBuffer> => {
    const result = await window.electron.ipcRenderer.invoke(
      'mixtape:decode-for-transport',
      filePath
    )
    const pcmData = normalizePcmData(result?.pcmData)
    const sampleRate = Number(result?.sampleRate) || 44100
    const channels = Math.max(1, Number(result?.channels) || 1)
    const totalFrames = Number(result?.totalFrames) || 0
    const frameCount =
      totalFrames > 0
        ? Math.min(totalFrames, Math.floor(pcmData.length / channels))
        : Math.floor(pcmData.length / channels)
    if (frameCount <= 0 || !pcmData.length) throw new Error(t('mixtape.transportDecodeEmpty'))
    const audioCtx = ctx.ensureTransportAudioContext(sampleRate)
    const buffer = audioCtx.createBuffer(channels, frameCount, sampleRate)
    fillAudioBufferFromInterleavedPcm(buffer, pcmData, channels, frameCount)
    return buffer
  }

  const ensureDecodedAudio = async (audioRef: PreloadAudioRef): Promise<AudioBuffer> => {
    const cached = readTransportBufferCache(audioRef.filePath)
    if (cached) {
      audioRef.audioBuffer = cached
      return cached
    }
    const filePath = audioRef.filePath
    let inflight = transportDecodeInflight.get(filePath)
    if (!inflight) {
      inflight = (async () => {
        const buffer =
          audioRef.decodeMode === 'browser'
            ? await decodeBrowser(filePath).catch(async () => await decodeIpc(filePath))
            : await decodeIpc(filePath)
        writeTransportBufferCache(filePath, buffer)
        return buffer
      })().finally(() => {
        transportDecodeInflight.delete(filePath)
      })
      transportDecodeInflight.set(filePath, inflight)
    }
    audioRef.audioBuffer = await inflight
    return audioRef.audioBuffer
  }

  const ensureDecodedStemAudio = async (stemAudio: TransportStemAudioRef): Promise<void> => {
    await ensureDecodedAudio(stemAudio)
  }

  const ensureDecodedAudioRef = async (audioRef: TransportAudioRef): Promise<void> => {
    await ensureDecodedAudio(audioRef)
  }

  const ensureDecodedTransportEntry = async (
    entry: TransportEntry,
    stemMode = ctx.isStemMixMode(),
    stale?: () => boolean
  ): Promise<void> => {
    const refs = entryAudioRefs(entry, stemMode)
    if (!entry.originalOnly && entry.windowSource && refs.some((ref) => !ref.audioBuffer)) {
      await prepareAuditionStems(
        [entry],
        { start: entry.startSec, end: entry.startSec + entry.duration },
        stale,
        ctx.resolveEntryEnvelopeValue
      )
      return
    }
    await Promise.all(refs.filter((ref) => !ref.audioBuffer).map(ensureDecodedAudio))
  }

  function entryAudioRefs(
    entry: TransportEntry,
    stemMode = ctx.isStemMixMode()
  ): PreloadAudioRef[] {
    if (entry.studioStem && entry.audioRef)
      return [entry.audioRef, ...Object.values(entry.stemAudioById ?? {})]
    if (entry.stemAudioById || stemMode) return Object.values(entry.stemAudioById ?? {})
    return entry.audioRef ? [entry.audioRef] : []
  }

  const loadSampleWaveform = async (
    clip: MixtapeSampleClip,
    bins = 144,
    stale?: () => boolean,
    vocalAnalysis?: VocalAnalysis | 'pair' | 'stems'
  ): Promise<number[]> => {
    const id = `sample:${clip.id}`
    const inspect = !!vocalAnalysis && clip.kind === 'vocal'
    const { clips, kinds } = waveformSources(clip, typeof vocalAnalysis === 'string', inspect)
    const { entries } = buildTransportPlaybackEntries(
      new Set(clips.map((c) => 'sample:' + c.id)),
      clips,
      true
    )
    const sample = entries.find((entry) => entry.trackId === id)
    if (!sample) return []
    if (kinds.length) {
      // Request all simultaneous curves in one model window.
      for (const kind of kinds) {
        const ref = entries.find((e) => e.trackId === id + '-' + kind)?.stemAudioById?.[kind]
        if (!sample.stemAudioById || !ref) throw Error('Missing sample stem reference')
        sample.stemAudioById[kind] = ref
      }
    }
    if (sample.windowSource) {
      await prepareAuditionStems(
        [sample],
        { start: sample.startSec, end: sample.startSec + sample.duration },
        stale
      )
      if (stale?.()) return []
    }
    const refs = sample.audioRef ? [sample.audioRef] : Object.values(sample.stemAudioById ?? {})
    await Promise.all(refs.filter((ref) => !ref.audioBuffer).map((ref) => ensureDecodedAudio(ref)))
    if (stale?.()) return []
    const count = Math.min(4096, Math.max(1, Math.ceil(bins)))
    if (typeof vocalAnalysis === 'string')
      return splitSampleWaveform(clip, sample, count, vocalAnalysis)
    if (inspect && vocalAnalysis)
      return analyzeVocalSample(clip, sample, count, vocalAnalysis, stale)
    const buffers = refs.flatMap((ref) => (ref.audioBuffer ? [ref.audioBuffer] : []))
    return buffers.length === refs.length ? buildSampleWaveform(clip, sample, buffers, count) : []
  }

  const decodeAllTransportEntries = async (entries: TransportEntry[], stale: () => boolean) => {
    const failed = new Set<string>()
    const decode = async (entry: TransportEntry) => {
      if (stale()) return
      try {
        await ensureDecodedTransportEntry(entry, ctx.isStemMixMode(), stale)
      } catch (error) {
        if (stale()) return
        failed.add(entry.trackId)
        console.error('[mixtape-transport] Audio preparation failed', entry.filePath, error)
      }
    }
    // File reads share the decode cache. Run model windows sequentially to bound memory.
    await Promise.all(entries.filter((entry) => !entry.windowSource).map(decode))
    for (const entry of entries.filter((item) => item.windowSource)) {
      if (stale()) break
      await decode(entry)
    }
    return failed.size
  }

  const collectUniqueTransportAudios = (entries: TransportEntry[]): PreloadAudioRef[] => {
    const unique = new RendererFilePathMap<PreloadAudioRef>()
    for (const entry of entries) {
      if (entry.windowSource) continue
      for (const ref of entryAudioRefs(entry)) unique.set(ref.filePath, ref)
    }
    return Array.from(unique.values())
  }

  const collectPriorityPreloadPaths = (entries: TransportEntry[]): Set<string> => {
    const selectedEntries: TransportEntry[] = []
    const selectedTrackIds = new Set<string>()
    const focusSec = Math.max(0, Number(ctx.playheadSec.value) || 0)
    const baseTrackLimit = ctx.isStemMixMode() ? 2 : TRANSPORT_PRELOAD_PRIORITY_TRACK_LIMIT
    // 展开到 4 轨时，同时发声的曲目会多于 3 首，预加载优先级窗口要跟着放大。
    const requestedTrackLimit = Math.floor(Number(ctx.resolveTransportPriorityTrackLimit?.()) || 0)
    const priorityTrackLimit = Math.max(
      baseTrackLimit,
      Number.isFinite(requestedTrackLimit) ? requestedTrackLimit : baseTrackLimit
    )
    const overlapping: TransportEntry[] = []
    const upcoming: TransportEntry[] = []
    const previous: TransportEntry[] = []

    for (const entry of entries) {
      const startSec = Math.max(0, Number(entry.startSec) || 0)
      const endSec = startSec + Math.max(0, Number(entry.duration) || 0)
      if (focusSec >= startSec && focusSec < endSec) {
        overlapping.push(entry)
        continue
      }
      if (startSec >= focusSec) {
        upcoming.push(entry)
        continue
      }
      previous.push(entry)
    }

    overlapping.sort((a, b) => a.startSec - b.startSec)
    upcoming.sort((a, b) => a.startSec - b.startSec)
    previous.sort((a, b) => b.startSec - a.startSec)

    const appendEntries = (candidates: TransportEntry[]) => {
      for (const entry of candidates) {
        if (selectedEntries.length >= priorityTrackLimit) return
        if (selectedTrackIds.has(entry.trackId)) continue
        selectedTrackIds.add(entry.trackId)
        selectedEntries.push(entry)
      }
    }

    appendEntries(overlapping)
    appendEntries(upcoming)
    appendEntries(previous)
    if (!selectedEntries.length) {
      appendEntries([...entries].sort((a, b) => a.startSec - b.startSec))
    }

    return new Set(collectUniqueTransportAudios(selectedEntries).map((ref) => ref.filePath))
  }

  const runTransportPreloadBatch = async (
    audioRefs: PreloadAudioRef[],
    version: number,
    trackVisibleProgress: boolean
  ) => {
    if (!audioRefs.length) return
    let cursor = 0
    const workerCount = Math.max(
      1,
      Math.min(resolveTransportPreloadConcurrencyCap(), audioRefs.length)
    )
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        if (version !== transportPreloadVersion) return
        const index = cursor
        cursor += 1
        if (index >= audioRefs.length) return
        const audioRef = audioRefs[index]
        try {
          await ensureDecodedAudio(audioRef)
        } catch (error) {
          console.error('[mixtape-transport] 预解码失败:', audioRef.filePath, error)
          if (trackVisibleProgress && version === transportPreloadVersion) {
            ctx.transportPreloadFailed.value += 1
          }
        } finally {
          if (trackVisibleProgress && version === transportPreloadVersion) {
            ctx.transportPreloadDone.value += 1
          }
        }
      }
    })
    await Promise.all(workers)
  }

  const preloadTransportBuffers = async () => {
    const version = ++transportPreloadVersion
    const plan = buildTransportEntries()
    const uniqueAudios = collectUniqueTransportAudios(plan.entries)
    const keepPaths = new RendererFilePathSet(uniqueAudios.map((item) => item.filePath))
    for (const key of Array.from(transportDecodedBufferCache.keys())) {
      if (!keepPaths.has(key)) {
        transportDecodedBufferCache.delete(key)
      }
    }
    if (!uniqueAudios.length) {
      ctx.transportPreloading.value = false
      resetTransportPreloadProgress()
      return
    }
    const priorityPaths = collectPriorityPreloadPaths(plan.entries)
    let visibleDone = 0
    const priorityPending: PreloadAudioRef[] = []
    const backgroundPending: PreloadAudioRef[] = []
    for (const audioRef of uniqueAudios) {
      const cached = readTransportBufferCache(audioRef.filePath)
      if (cached) {
        audioRef.audioBuffer = cached
        if (priorityPaths.has(audioRef.filePath)) {
          visibleDone += 1
        }
        continue
      }
      if (priorityPaths.has(audioRef.filePath)) {
        priorityPending.push(audioRef)
      } else {
        backgroundPending.push(audioRef)
      }
    }
    ctx.transportPreloadTotal.value = visibleDone + priorityPending.length
    ctx.transportPreloadDone.value = visibleDone
    ctx.transportPreloadFailed.value = 0
    if (!priorityPending.length) {
      ctx.transportPreloading.value = false
      resetTransportPreloadProgress()
      if (backgroundPending.length) {
        await runTransportPreloadBatch(backgroundPending, version, false)
      }
      return
    }
    ctx.transportPreloading.value = true
    await runTransportPreloadBatch(priorityPending, version, true)
    if (version !== transportPreloadVersion) return
    ctx.transportPreloading.value = false
    resetTransportPreloadProgress()
    if (!backgroundPending.length) return
    await runTransportPreloadBatch(backgroundPending, version, false)
  }

  const scheduleTransportPreload = () => {
    clearTransportPreloadTimer()
    transportPreloadTimer = setTimeout(() => {
      transportPreloadTimer = null
      void preloadTransportBuffers()
    }, 80)
  }

  const cleanupTransportAudioData = () => {
    cancelTransportPreload()
    transportDecodeInflight.clear()
    transportDecodedBufferCache.clear()
  }

  return {
    buildTransportEntries,
    loadSampleWaveform,
    buildTransportPlaybackEntries,
    remapVolumeMuteSegmentsForBpm,
    readTransportBufferCache,
    readOriginalAudio: (filePath: string) =>
      ensureDecodedAudio({
        filePath,
        decodeMode: canPlayHtmlAudio(filePath) ? 'browser' : 'ipc',
        audioBuffer: null
      }),
    ensureDecodedStemAudio,
    ensureDecodedAudioRef,
    ensureDecodedTransportEntry,
    decodeAllTransportEntries,
    scheduleTransportPreload,
    cancelTransportPreload,
    releaseStreamEntry(entry: TransportEntry) {
      for (const ref of [entry.audioRef, ...Object.values(entry.stemAudioById ?? {})]) {
        if (!ref) continue
        ref.audioBuffer = null
        transportDecodedBufferCache.delete(ref.filePath)
      }
    },
    cleanupTransportAudioData
  }
}
