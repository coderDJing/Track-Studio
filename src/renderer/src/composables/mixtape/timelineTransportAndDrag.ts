import { needsPitchProcessor } from '@shared/mixtapeTrackPitch'
import { scheduledSongSpans } from './orderPlayback'
import { preparePlaybackEntry, studioGraphError } from './studioVstLive'
import type { createLaneMonitor } from './mixtapeLaneMonitor'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { applyGraphEnvelopes } from './timelineGraphEnvelopes'
import { resolveEntryStemIds } from './timelineSampleClips'
import { resolveTransportClockSec, scheduleTransportStart } from './timelineTransportClock'
import { createTimelineTransportNavigation } from './timelineTransportNavigation'
import { ref, shallowRef, type Ref } from 'vue'
import type { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import { normalizeBeatOffset as normalizeBeatOffsetByGrid } from '@renderer/composables/mixtape/beatSyncModel'
import { applyTimelineTransportSync } from '@renderer/composables/mixtape/timelineTransportSync'
import {
  configureTitleAudioVisualizerAnalyser,
  registerTitleAudioVisualizerSource,
  unregisterTitleAudioVisualizerSource,
  type TitleAudioVisualizerSource
} from '@renderer/composables/titleAudioVisualizerBridge'
import {
  createTimelineTransportRenderWavModule,
  type MixtapeOutputProgressPayload,
  type MixtapeRenderedWavResult
} from '@renderer/composables/mixtape/timelineTransportRenderWav'
import { createTimelineTransportTrackDragModule } from '@renderer/composables/mixtape/timelineTransportTrackDrag'
import { createTimelineTransportResolversModule } from '@renderer/composables/mixtape/timelineTransportResolvers'
import { ensureTransportSequencerWorkletModule } from '@renderer/composables/mixtape/timelineTransportPlayableSource'
import {
  disconnectTransportTracks,
  prepareTransportTrackGraphNode,
  type PreparedTransportTrackGraphNode,
  type TrackGraphNode,
  type TransportPlaybackSourceMode
} from '@renderer/composables/mixtape/timelineTransportPlaybackNodes'
import {
  createTimelineTransportAudioDataModule,
  type TransportEntry,
  type TransportStemId
} from '@renderer/composables/mixtape/timelineTransportAudioData'
import { hasInternalPlaybackSequence } from '@renderer/composables/mixtape/timelineTransportPlaybackSequence'
import { entryAudibleEndSec } from './timelineSampleEffects'
import { prepareStudioLoudness, readStudioMaster } from './mixtapeStudioMasterState'
import { createStudioLimiter } from './mixtapeStudioMasterAudio'
import {
  resolveEntryPlaybackOffsetSourceSec,
  resolveEntryPlaybackOffsetPlanSec
} from '@renderer/composables/mixtape/timelineTransportPositionMapping'
import type {
  MixtapeEnvelopeParamId,
  MixtapeMixMode,
  MixtapeMuteSegment,
  TimelineLayoutSnapshot,
  MixtapeTrack,
  MixtapeStemStatus
} from '@renderer/composables/mixtape/types'

export type { MixtapeOutputProgressPayload, MixtapeRenderedWavResult }

const MIX_ENVELOPE_PARAMS_TRADITIONAL: MixtapeEnvelopeParamId[] = [
  'gain',
  'high',
  'mid',
  'low',
  'volume'
]
const MIX_ENVELOPE_PARAMS_4STEMS: MixtapeEnvelopeParamId[] = [
  'gain',
  'vocal',
  'inst',
  'bass',
  'drums',
  'volume'
]
const STEM_IDS_4STEMS: TransportStemId[] = ['vocal', 'inst', 'bass', 'drums']
const MIXTAPE_SEGMENT_MUTE_GAIN = 0.0001

type ValueRef<T> = Ref<T>
type TimelineScrollHost = InstanceType<typeof OverlayScrollbarsComponent>

type TimelineTransportAndDragContext = {
  tracks: ValueRef<MixtapeTrack[]>
  laneMonitor: ReturnType<typeof createLaneMonitor>
  sampleClips?: Readonly<Ref<MixtapeSampleClip[]>>
  laneCount?: ValueRef<number>
  mixtapeMixMode: ValueRef<MixtapeMixMode>
  mixtapeStemMode: ValueRef<unknown>
  timelineLayout: ValueRef<TimelineLayoutSnapshot>
  normalizedRenderZoom: ValueRef<number>
  timelineScrollRef: ValueRef<TimelineScrollHost | null>
  timelineScrollLeft: ValueRef<number>
  timelineViewportWidth: ValueRef<number>
  isTimelinePanning: ValueRef<boolean>
  isOverviewDragging: ValueRef<boolean>
  rulerRef: ValueRef<HTMLElement | null>
  buildSequentialLayoutForZoom: (zoomValue: number) => TimelineLayoutSnapshot
  resolveRenderPxPerSec: (zoomValue: number) => number
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackTempoRatio: (track: MixtapeTrack, targetBpm?: number) => number
  resolveTrackFirstBeatSeconds: (track: MixtapeTrack, targetBpm?: number) => number
  computeTimelineDuration: () => number
  scheduleFullPreRender: () => void
  scheduleWorkerPreRender: () => void
  syncTimelineScrollState: () => void
}

export const createTimelineTransportAndDragModule = (ctx: TimelineTransportAndDragContext) => {
  const {
    tracks,
    laneCount,
    mixtapeMixMode,
    timelineLayout,
    normalizedRenderZoom,
    timelineScrollRef,
    timelineScrollLeft,
    timelineViewportWidth,
    isTimelinePanning,
    isOverviewDragging,
    rulerRef,
    buildSequentialLayoutForZoom,
    resolveRenderPxPerSec,
    resolveTrackDurationSeconds,
    resolveTrackSourceDurationSeconds,
    resolveTrackTempoRatio,
    resolveTrackFirstBeatSeconds,
    computeTimelineDuration,
    scheduleFullPreRender,
    scheduleWorkerPreRender,
    syncTimelineScrollState
  } = ctx

  const transportPlaying = ref(false)
  const transportSongSpans = shallowRef<ReturnType<typeof scheduledSongSpans>>(new Map())
  const transportDecoding = ref(false)
  const transportPreloading = ref(false)
  const transportPreloadDone = ref(0)
  const transportPreloadTotal = ref(0)
  const transportPreloadFailed = ref(0)
  const playheadSec = ref(0)
  const playheadVisible = ref(false)
  const transportError = ref('')

  let studioAudioTimer = 0
  let transportBaseSec = 0
  let transportAudioStartAt = 0
  let transportDurationSec = 0
  let masterLimiter: Awaited<ReturnType<typeof createStudioLimiter>> | undefined
  let transportAudioCtx: AudioContext | null = null
  let transportMasterGainNode: GainNode | null = null
  let transportMasterVolume = 0.8
  let transportAnalyserNode: AnalyserNode | null = null
  let transportGraphNodes: TrackGraphNode[] = []
  let transportMasterTrackId = ''
  let transportVersion = 0
  let transportSequencerWorkletReady = false
  const titleAudioVisualizerSource: TitleAudioVisualizerSource = {
    getAnalyser: () => transportAnalyserNode
  }

  registerTitleAudioVisualizerSource('mixtapeWindow', titleAudioVisualizerSource)

  const clampNumber = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value))
  const normalizeBeatOffset = (value: unknown, interval: number) => {
    return normalizeBeatOffsetByGrid(value, interval)
  }
  const normalizeStartSec = (value: unknown) => {
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return null
    return Number(numeric.toFixed(4))
  }
  const normalizeMixtapeStemStatus = (value: unknown): MixtapeStemStatus => {
    if (
      value === 'idle' ||
      value === 'pending' ||
      value === 'running' ||
      value === 'ready' ||
      value === 'failed'
    ) {
      return value
    }
    return 'ready'
  }
  const isStemMixMode = (): boolean =>
    (mixtapeMixMode?.value as MixtapeMixMode | undefined) === 'stem'
  const resolveMixEnvelopeParams = (): MixtapeEnvelopeParamId[] =>
    isStemMixMode() ? MIX_ENVELOPE_PARAMS_4STEMS : MIX_ENVELOPE_PARAMS_TRADITIONAL
  const resolveStemIdsForMode = (): TransportStemId[] => STEM_IDS_4STEMS
  const resolveTrackStemFilePath = (track: MixtapeTrack, stemId: TransportStemId): string => {
    if (stemId === 'vocal') return String(track.stemVocalPath || '').trim()
    if (stemId === 'inst') return String(track.stemInstPath || '').trim()
    if (stemId === 'bass') return String(track.stemBassPath || '').trim()
    return String(track.stemDrumsPath || '').trim()
  }
  const hasEntryInternalSequence = (entry: TransportEntry) =>
    hasInternalPlaybackSequence(entry.playbackSequence)
  const resolvePlaybackSourceMode = (entry: TransportEntry): TransportPlaybackSourceMode => {
    const hasSequence = hasEntryInternalSequence(entry)
    if (hasSequence && needsPitchProcessor(entry)) return 'sequenced-r3'
    if (hasSequence && transportSequencerWorkletReady) {
      return 'sequenced-buffer'
    }
    if (needsPitchProcessor(entry)) return 'r3'
    return 'buffer'
  }

  const persistTrackStartSec = async (
    entries: Array<{
      itemId: string
      startSec?: number
      bpm?: number
      masterTempo?: boolean
      originalBpm?: number
      laneIndex?: number
    }>
  ) => {
    if (!entries.length || !window?.electron?.ipcRenderer?.invoke) return
    try {
      await window.electron.ipcRenderer.invoke('mixtape:update-track-start-sec', { entries })
    } catch (error) {
      console.error('[mixtape] update track timing failed', {
        count: entries.length,
        error
      })
    }
  }

  const persistTrackVolumeMuteSegments = async (
    entries: Array<{ itemId: string; segments: MixtapeMuteSegment[] }>
  ) => {
    if (!entries.length || !window?.electron?.ipcRenderer?.invoke) return
    try {
      await window.electron.ipcRenderer.invoke('mixtape:update-volume-mute-segments', {
        entries: entries.map((item) => ({
          itemId: item.itemId,
          segments: item.segments.map((segment) => ({
            startSec: Number(segment.startSec),
            endSec: Number(segment.endSec)
          }))
        }))
      })
    } catch (error) {
      console.error('[mixtape] update volume mute segments failed', {
        count: entries.length,
        error
      })
    }
  }

  const transportDurationSecRef = {
    get value() {
      return transportDurationSec
    },
    set value(value: number) {
      transportDurationSec = value
    }
  }
  const {
    timelineDurationSec,
    transportPreloadPercent,
    resolveTimelineDisplayX,
    resolveTimelineSecByX,
    overviewPlayheadStyle,
    rulerPlayheadStyle,
    timelinePlayheadStyle,
    playheadTimeLabel,
    timelineDurationLabel,
    rulerMinuteTicks,
    rulerInactiveStyle,
    resolveTrackStartSec,
    resolveTrackMixEnvelope,
    resolveEntryEnvelopeValue,
    resolveEntryEqDbValue
  } = createTimelineTransportResolversModule({
    trackSolo: ctx.laneMonitor.trackSolo,
    tracks,
    timelineLayout,
    normalizedRenderZoom,
    timelineScrollLeft,
    timelineViewportWidth,
    rulerRef,
    playheadSec,
    playheadVisible,
    transportPlaying,
    transportPreloadDone,
    transportPreloadTotal,
    transportDurationSecRef,
    computeTimelineDuration,
    resolveRenderPxPerSec,
    buildSequentialLayoutForZoom,
    clampNumber,
    segmentMuteGain: MIXTAPE_SEGMENT_MUTE_GAIN
  })

  const {
    buildTransportEntries,
    buildTransportPlaybackEntries,
    loadSampleWaveform,
    readOriginalAudio,
    remapVolumeMuteSegmentsForBpm,
    readTransportBufferCache,
    ensureDecodedAudioRef,
    ensureDecodedStemAudio,
    ensureDecodedTransportEntry,
    decodeAllTransportEntries,
    scheduleTransportPreload,
    releaseStreamEntry,
    cleanupTransportAudioData
  } = createTimelineTransportAudioDataModule({
    tracks,
    sampleClips: ctx.sampleClips,
    isSampleMuted: ctx.laneMonitor.isSampleMuted,
    playheadSec,
    normalizedRenderZoom,
    timelineLayout,
    resolveRenderPxPerSec,
    buildSequentialLayoutForZoom,
    resolveTimelineSecByX,
    resolveTrackSourceDurationSeconds,
    resolveTrackTempoRatio,
    resolveTrackFirstBeatSeconds,
    resolveTrackDurationSeconds,
    resolveTrackStartSec,
    resolveTrackMixEnvelope,
    resolveMixEnvelopeParams,
    resolveEntryEnvelopeValue,
    resolveStemIdsForMode,
    resolveTrackStemFilePath,
    isStemMixMode,
    normalizeMixtapeStemStatus,
    ensureTransportAudioContext: (sampleRate?: number) => ensureTransportAudioContext(sampleRate),
    transportPreloading,
    transportPreloadDone,
    transportPreloadTotal,
    transportPreloadFailed,
    resolveTransportPriorityTrackLimit: () => {
      const numeric = Number(laneCount?.value)
      return Number.isFinite(numeric) ? Math.floor(numeric) : 0
    }
  })

  const ensureTransportAudioContext = (sampleRate?: number): AudioContext => {
    if (transportAudioCtx && transportAudioCtx.state !== 'closed') {
      return transportAudioCtx
    }
    transportAudioCtx = new AudioContext(sampleRate ? { sampleRate } : undefined)
    // 注册到全局列表，窗口关闭时可立即挂起所有 AudioContext
    const contexts = (window.__FRKB_AUDIO_CONTEXTS__ ??= [])
    contexts.push(transportAudioCtx)
    transportMasterGainNode = null
    transportAnalyserNode = null
    return transportAudioCtx
  }

  const setTransportMasterVolume = (value: number) => {
    const numeric = Number(value)
    transportMasterVolume = clampNumber(Number.isFinite(numeric) ? numeric : 0.8, 0, 1)
    if (transportMasterGainNode && transportAudioCtx && transportAudioCtx.state !== 'closed') {
      try {
        transportMasterGainNode.gain.setTargetAtTime(
          transportMasterVolume,
          transportAudioCtx.currentTime,
          0.03
        )
      } catch {
        transportMasterGainNode.gain.value = transportMasterVolume
      }
    }
    return transportMasterVolume
  }

  const resolveTransportOutputNode = (ctx: AudioContext) => {
    if (!transportMasterGainNode || transportAudioCtx !== ctx) {
      transportMasterGainNode = ctx.createGain()
      transportMasterGainNode.gain.value = transportMasterVolume
      transportMasterGainNode.connect(ctx.destination)
    }
    if (!transportAnalyserNode || transportAnalyserNode.context !== ctx) {
      try {
        transportAnalyserNode?.disconnect()
      } catch {}
      transportAnalyserNode = configureTitleAudioVisualizerAnalyser(ctx.createAnalyser())
      transportAnalyserNode.connect(transportMasterGainNode)
    }
    return transportAnalyserNode
  }
  const clearTransportGraphNodes = () => {
    disconnectTransportTracks(transportGraphNodes)
    transportGraphNodes = []
    transportMasterTrackId = ''
  }

  const stopTransport = () => {
    if (transportSongSpans.value.size) transportSongSpans.value = new Map()
    ctx.laneMonitor.disconnect()
    transportVersion += 1
    if (studioAudioTimer) {
      window.clearInterval(studioAudioTimer)
      studioAudioTimer = 0
    }
    transportPlaying.value = false
    transportDecoding.value = false
    transportAudioStartAt = 0
    clearTransportGraphNodes()
    masterLimiter?.dispose()
    masterLimiter = undefined
  }

  const resolveTransportDuration = () => {
    const total = transportDurationSec > 0 ? transportDurationSec : timelineDurationSec.value
    if (!Number.isFinite(total) || total <= 0) return 0
    return total
  }

  const currentPlayheadSec = () =>
    transportPlaying.value && transportAudioCtx
      ? resolveTransportClockSec(
          transportAudioCtx.currentTime,
          transportAudioStartAt,
          transportBaseSec
        )
      : playheadSec.value

  const finishTransportPlayback = () => {
    const current = currentPlayheadSec()
    stopTransport()
    // 暂停保留实际输出位置，继续播放从这里恢复。
    playheadSec.value = Math.min(resolveTransportDuration(), current)
  }

  const handleTransportStop = () => {
    finishTransportPlayback()
    // 暂停时保持播放中线可见，只在真正停止时隐藏
  }

  const {
    selectedTransitionStart,
    followPlayheadEnabled,
    suspendFollowPlayhead,
    resumeFollowPlayhead,
    clearPendingPlayhead,
    getPendingPlayheadSec,
    locateTrackOnTimeline,
    syncTimelineScrollByPlayhead,
    resolveTransportMinStartSec,
    resolveTransportRestartSec,
    seekPlayhead,
    transitionNavigation,
    handleRulerSeek,
    handleToggleFollowPlayhead
  } = createTimelineTransportNavigation({
    tracks,
    sampleClips: ctx.sampleClips,
    timelineLayout,
    normalizedRenderZoom,
    timelineScrollRef,
    timelineScrollLeft,
    timelineViewportWidth,
    isTimelinePanning,
    isOverviewDragging,
    timelineDurationSec,
    playheadSec,
    playheadVisible,
    transportPlaying,
    transportDecoding,
    transportPreloading,
    clampNumber,
    buildSequentialLayoutForZoom,
    resolveRenderPxPerSec,
    resolveTimelineDisplayX,
    resolveTimelineSecByX,
    resolveTrackDurationSeconds,
    resolveTrackSourceDurationSeconds,
    resolveTransportDuration,
    currentPlayheadSec,
    syncTimelineScrollState,
    stopTransport,
    startTransportFrom: (sec, transitionStart) => startTransportFrom(sec, transitionStart)
  })

  const { stream, renderMixRange, renderMixtapeOutputWav } = createTimelineTransportRenderWavModule(
    {
      t,
      releaseStreamEntry,
      isSampleMuted: ctx.laneMonitor.isSampleMuted,
      buildTransportPlaybackEntries,
      buildTransportEntries,
      readTransportBufferCache,
      ensureDecodedTransportEntry,
      ensureDecodedAudioRef,
      ensureDecodedStemAudio,
      getTransportAudioContext: () => transportAudioCtx,
      clampNumber,
      resolveEntryEqDbValue,
      resolveEntryEnvelopeValue,
      isStemMode: () => isStemMixMode(),
      applyTransportMixParamsAtTimelineSec: (timelineSec: number, options?) =>
        applyTransportMixParamsAtTimelineSec(timelineSec, options),
      resolveStemIdsForMode,
      mirrorTransportStemPlaybackRates: (
        nodes: TrackGraphNode[],
        audioCtx: BaseAudioContext | null,
        automationAtSec?: number
      ) => mirrorTransportStemPlaybackRates(nodes, audioCtx, automationAtSec)
    }
  )

  const resolveTransportPlanSampleRate = (entries: TransportEntry[]) => {
    for (const entry of entries) {
      if (entry.originalOnly || entry.stemAudioById || isStemMixMode()) {
        for (const stemId of resolveEntryStemIds(entry, resolveStemIdsForMode())) {
          const sampleRate = Number(entry.stemAudioById?.[stemId]?.audioBuffer?.sampleRate || 0)
          if (Number.isFinite(sampleRate) && sampleRate > 0) return sampleRate
        }
        continue
      }
      const sampleRate = Number(entry.audioRef?.audioBuffer?.sampleRate || 0)
      if (Number.isFinite(sampleRate) && sampleRate > 0) return sampleRate
    }
    return undefined
  }

  const applyTransportMixParamsAtTimelineSec = (
    timelineSec: number,
    options?: {
      nodes?: TrackGraphNode[]
      audioCtx?: BaseAudioContext | null
      automationAtSec?: number
    }
  ) => {
    const audioCtx = options?.audioCtx ?? transportAudioCtx
    const nodes = options?.nodes ?? transportGraphNodes
    if (!audioCtx) return
    const now =
      typeof options?.automationAtSec === 'number' && Number.isFinite(options.automationAtSec)
        ? Number(options.automationAtSec)
        : audioCtx.currentTime
    applyGraphEnvelopes(
      nodes,
      timelineSec,
      now,
      (entry, param, time) =>
        resolveEntryEnvelopeValue(entry, param, time, audioCtx === transportAudioCtx),
      (entry, band, time) =>
        resolveEntryEqDbValue(entry, band, time, audioCtx === transportAudioCtx)
    )
  }

  function mirrorTransportStemPlaybackRates(
    nodes: TrackGraphNode[],
    audioCtx: BaseAudioContext | null,
    automationAtSec?: number
  ) {
    if (!audioCtx) return
    const now =
      typeof automationAtSec === 'number' && Number.isFinite(automationAtSec)
        ? Number(automationAtSec)
        : audioCtx.currentTime
    for (const node of nodes) {
      const primaryRate = clampNumber(Number(node.source.playbackRate.value) || 1, 0.25, 4)
      for (const stemNode of node.stemNodes || []) {
        if (stemNode.source === node.source) continue
        try {
          stemNode.source.playbackRate.setTargetAtTime(primaryRate, now, 0.04)
        } catch {}
      }
    }
  }

  const startTransportFrom = async (rawStartSec: number, transitionStart: number | null = null) => {
    resumeFollowPlayhead()
    clearPendingPlayhead()
    selectedTransitionStart.value = transitionStart
    stopTransport()
    const version = ++transportVersion
    transportDecoding.value = true
    try {
      await prepareAndStartTransport(rawStartSec, version)
    } catch (error) {
      if (transportVersion !== version) return
      stopTransport()
      transportError.value = studioGraphError(error, t)
      console.error('[mixtape-transport] playback preparation failed', error)
    } finally {
      if (transportVersion === version) transportDecoding.value = false
    }
  }

  const prepareAndStartTransport = async (rawStartSec: number, version: number) => {
    const plan = buildTransportPlaybackEntries()
    const unready = plan.missingStemAssetCount + plan.stemNotReadyCount
    if (unready > 0) {
      transportError.value = t('mixtape.transportStemNotReady', { count: unready })
      return
    }
    const entries = plan.entries
    const settings = await readStudioMaster()
    const remaining = entries.filter((entry) => entry.startSec + entry.duration > rawStartSec)
    if (transportVersion !== version) return
    plan.decodeFailedCount = await decodeAllTransportEntries(
      remaining,
      () => transportVersion !== version
    )
    if (transportVersion !== version) return

    const playableEntries = entries.filter((entry) => {
      if (entry.originalOnly || entry.stemAudioById || isStemMixMode()) {
        const requiredStemIds = resolveEntryStemIds(entry, resolveStemIdsForMode())
        return requiredStemIds.every((stemId) => !!entry.stemAudioById?.[stemId]?.audioBuffer)
      }
      return Boolean(entry.audioRef?.audioBuffer)
    })
    const duration = entries.reduce((max, entry) => Math.max(max, entryAudibleEndSec(entry)), 0)
    transportDurationSec = duration
    const minStartSec = entries.reduce(
      (min, entry) => Math.min(min, Number(entry.startSec) || 0),
      0
    )
    const startSec = clampNumber(rawStartSec, minStartSec, Math.max(minStartSec, duration))
    const silentStemTrackCount = isStemMixMode()
      ? Math.max(0, plan.missingStemAssetCount) + Math.max(0, plan.stemNotReadyCount)
      : 0
    transportError.value = ''

    const hasPlayableTimelineRange = entries.length > 0 && duration > 0 && startSec < duration
    if (!hasPlayableTimelineRange || playableEntries.length <= 0) {
      playheadSec.value = startSec
      playheadVisible.value = hasPlayableTimelineRange && playableEntries.length <= 0
      transportPlaying.value = false
      if (plan.decodeFailedCount > 0) {
        transportError.value = t('mixtape.transportDecodeFailed', {
          count: plan.decodeFailedCount
        })
      } else if (isStemMixMode() && silentStemTrackCount > 0) {
        transportError.value = t('mixtape.transportStemNotReady', {
          count: silentStemTrackCount
        })
      } else if (plan.missingDurationCount > 0) {
        transportError.value = t('mixtape.transportMissingDuration', {
          count: plan.missingDurationCount
        })
      } else {
        transportError.value = t('mixtape.transportNoPlayableTracks')
      }
      return
    }

    await prepareStudioLoudness(
      playableEntries.filter((entry) => entry.startSec + entry.duration > startSec),
      settings
    )
    if (transportVersion !== version) return

    transportSequencerWorkletReady = false
    const sampleRate = resolveTransportPlanSampleRate(playableEntries)
    const transportCtx = ensureTransportAudioContext(sampleRate)
    if (
      settings?.limiter ||
      settings?.compressor?.enabled ||
      settings?.vst?.some((s) => !s.bypass)
    ) {
      const limiter = await createStudioLimiter(
        transportCtx,
        resolveTransportOutputNode(transportCtx),
        settings,
        startSec,
        entries.find((e) => !e.sampleClip && e.bpm > 0)?.bpm ?? 120,
        () => {
          if (transportVersion !== version) return
          stopTransport()
          transportError.value = t('mixtape.studio.vstUnderrun')
        }
      )
      if (transportVersion !== version) {
        limiter.dispose()
        return
      }
      masterLimiter = limiter
    }
    if (transportCtx.state === 'suspended') {
      try {
        await transportCtx.resume()
      } catch {}
    }
    const needsSequencedBuffer = playableEntries.some(
      (entry) => hasEntryInternalSequence(entry) && !needsPitchProcessor(entry)
    )
    if (needsSequencedBuffer) {
      try {
        await ensureTransportSequencerWorkletModule(transportCtx)
        transportSequencerWorkletReady = true
      } catch (error) {
        if (transportVersion !== version) return
        stopTransport()
        console.error('[mixtape-transport] sequencer worklet unavailable', error)
        transportError.value = t('mixtape.transportSequencerUnavailable')
        playheadVisible.value = false
        transportPlaying.value = false
        return
      }
    }
    if (transportVersion !== version) return

    if (plan.decodeFailedCount > 0) {
      transportError.value = t('mixtape.transportPartialDecodeFailed', {
        count: plan.decodeFailedCount
      })
    } else if (isStemMixMode() && silentStemTrackCount > 0) {
      transportError.value = t('mixtape.transportStemSilentHint', {
        count: silentStemTrackCount
      })
    }

    playheadVisible.value = true
    playheadSec.value = startSec
    syncTimelineScrollByPlayhead(startSec)
    const preparedNodes: Array<{
      delaySec: number
      node: PreparedTransportTrackGraphNode
    }> = []
    try {
      for (const planned of playableEntries) {
        if (planned.startSec + planned.duration <= startSec) continue
        if (
          (planned.rangeStems || isStemMixMode()) &&
          !planned.sampleClip &&
          planned.audioRef &&
          !planned.audioRef.audioBuffer
        )
          await ensureDecodedAudioRef(planned.audioRef)
        const entry = await preparePlaybackEntry(planned, () => transportVersion !== version)
        const entryEnd = entry.startSec + entry.duration
        if (entryEnd <= startSec) continue
        const delaySec = Math.max(0, entry.startSec - startSec)
        const offsetTimelineSec = Math.max(0, startSec - entry.startSec)
        const preparedNode = await prepareTransportTrackGraphNode({
          entry,
          offsetTimelineSec,
          offsetPlanSec: resolveEntryPlaybackOffsetPlanSec(entry, offsetTimelineSec),
          offsetSourceSec: resolveEntryPlaybackOffsetSourceSec(entry, offsetTimelineSec),
          transportGraphNodes,
          isStemMixMode,
          resolveStemIdsForMode,
          ensureTransportAudioContext,
          resolveTransportOutputNode: (audio) =>
            ctx.laneMonitor.output(
              entry.echoTap?.sourceId ?? entry.trackId,
              audio,
              masterLimiter?.node ?? resolveTransportOutputNode(audio)
            ),
          resolvePlaybackSourceMode,
          resolveEntryEnvelopeValue: (e, p, t) => resolveEntryEnvelopeValue(e, p, t, true),
          resolveEntryEqDbValue: (e, p, t) => resolveEntryEqDbValue(e, p, t, true)
        })
        if (transportVersion !== version) {
          preparedNode?.dispose()
          for (const prepared of preparedNodes) prepared.node.dispose()
          return
        }
        if (preparedNode) preparedNodes.push({ delaySec, node: preparedNode })
      }
    } catch (error) {
      for (const prepared of preparedNodes) prepared.node.dispose()
      if (transportVersion !== version) return
      console.error('[mixtape-transport] R3 playback initialisation failed', error)
      stopTransport()
      transportError.value = studioGraphError(error, t)
      playheadVisible.value = false
      transportPlaying.value = false
      return
    }

    const scheduleStartAt = scheduleTransportStart(transportCtx, startSec)
    transportBaseSec = startSec
    masterLimiter?.schedule?.(scheduleStartAt, startSec)
    transportAudioStartAt = scheduleStartAt + (masterLimiter?.latency ?? 0)
    transportPlaying.value = true
    try {
      await Promise.all(
        preparedNodes.map((prepared) => prepared.node.start(scheduleStartAt + prepared.delaySec))
      )
      if (transportVersion !== version) {
        for (const prepared of preparedNodes) prepared.node.dispose()
        return
      }
    } catch (error) {
      for (const prepared of preparedNodes) prepared.node.dispose()
      if (transportVersion !== version) return
      console.error('[mixtape-transport] R3 playback scheduling failed', error)
      stopTransport()
      transportError.value = t('mixtape.transportPlaybackStartFailed')
      transportPlaying.value = false
      playheadVisible.value = false
      return
    }

    transportSongSpans.value = scheduledSongSpans(transportGraphNodes)
    const tick = () => {
      if (!transportPlaying.value || transportVersion !== version) return
      const current = resolveTransportClockSec(transportCtx.currentTime, scheduleStartAt, startSec)
      applyTransportMixParamsAtTimelineSec(current)
      const syncResult = applyTimelineTransportSync({
        nodes: transportGraphNodes,
        timelineSec: current,
        masterTrackId: transportMasterTrackId,
        audioCtx: transportAudioCtx
      })
      transportMasterTrackId = syncResult.masterTrackId
      mirrorTransportStemPlaybackRates(transportGraphNodes, transportAudioCtx)
      const audible = resolveTransportClockSec(
        transportCtx.currentTime,
        transportAudioStartAt,
        startSec
      )
      playheadSec.value = audible
      syncTimelineScrollByPlayhead(audible)
      if (audible >= transportDurationSec) {
        stopTransport()
        // 播放结束时保持播放中线可见
        playheadSec.value = transportDurationSec
        return
      }
    }
    // The audio graph keeps playing while a project window is hidden and animation frames pause.
    studioAudioTimer = window.setInterval(tick, 1000 / 60)
  }

  const handleTransportToggle = () => {
    if (transportPlaying.value || transportDecoding.value) {
      finishTransportPlayback()
      return
    }
    void startTransportFrom(resolveTransportRestartSec())
  }

  const handleTransportPlayFromStart = () => {
    const pending = getPendingPlayheadSec()
    if (pending !== null && playheadSec.value === pending) {
      void startTransportFrom(pending, selectedTransitionStart.value)
    } else {
      void startTransportFrom(resolveTransportMinStartSec())
    }
  }

  const stopTransportForTrackChange = () => {
    if (!transportPlaying.value && !transportDecoding.value) return
    stopTransport()
    playheadVisible.value = false
  }

  const { isTrackDragging, phraseGuide, handleTrackDragStart, cleanupTrackDrag } =
    createTimelineTransportTrackDragModule({
      tracks,
      laneCount,
      normalizedRenderZoom,
      resolveRenderPxPerSec,
      resolveTrackDurationSeconds,
      resolveTrackSourceDurationSeconds,
      resolveTrackFirstBeatSeconds,
      resolveTimelineSecByX,
      stopTransportForTrackChange,
      scheduleFullPreRender,
      scheduleWorkerPreRender,
      persistTrackStartSec,
      persistTrackVolumeMuteSegments,
      remapVolumeMuteSegmentsForBpm,
      normalizeStartSec,
      clampNumber,
      normalizeBeatOffset
    })

  const cleanupTransportAndDrag = () => {
    cleanupTransportAudioData()
    stopTransport()
    cleanupTrackDrag()
    if (transportMasterGainNode) {
      try {
        transportMasterGainNode.disconnect()
      } catch {}
      transportMasterGainNode = null
    }
    unregisterTitleAudioVisualizerSource('mixtapeWindow', titleAudioVisualizerSource)
    try {
      transportAnalyserNode?.disconnect()
    } catch {}
    transportAnalyserNode = null
    // 关闭 AudioContext 释放资源
    if (transportAudioCtx && transportAudioCtx.state !== 'closed') {
      try {
        void transportAudioCtx.close()
      } catch {}
      transportAudioCtx = null
    }
  }

  return {
    isTrackDragging,
    phraseGuide,
    transportSongSpans,
    transportPlaying,
    transportDecoding,
    transportPreloading,
    transportPreloadDone,
    transportPreloadTotal,
    transportPreloadPercent,
    playheadSec,
    playheadVisible,
    followPlayheadEnabled,
    suspendFollowPlayhead,
    transportError,
    timelineDurationSec,
    playheadTimeLabel,
    overviewPlayheadStyle,
    timelineDurationLabel,
    rulerMinuteTicks,
    rulerInactiveStyle,
    rulerPlayheadStyle,
    timelinePlayheadStyle,
    handleTransportToggle,
    transitionAudio: {
      clock: () =>
        transportPlaying.value
          ? {
              origin: transportAudioStartAt,
              start: transportBaseSec,
              end: resolveTransportDuration(),
              loop: false
            }
          : null,
      readOriginalAudio,
      stream,
      seek: (sec: number, reveal = true) => seekPlayhead(sec, null, reveal),
      render: renderMixRange,
      output: () => {
        const context = ensureTransportAudioContext()
        return { context, output: resolveTransportOutputNode(context) }
      }
    },
    startTransportFrom,
    transitionNavigation,
    handleTransportPlayFromStart,
    handleTransportStop,
    handleRulerSeek,
    locateTrackOnTimeline,
    handleToggleFollowPlayhead,
    stopTransportForTrackChange,
    handleTrackDragStart,
    scheduleTransportPreload,
    cleanupTransportAndDrag,
    loadSampleWaveform,
    renderMixtapeOutputWav,
    setTransportMasterVolume
  }
}
