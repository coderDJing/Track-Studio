import { needsPitchProcessor } from '@shared/mixtapeTrackPitch'
import { DEFAULT_MIXTAPE_STEM_PROFILE, type MixtapeStemProfile } from '@shared/mixtapeStemProfiles'
import { prepareExportVoice } from './mixtapeExportStemWindows'
import type { MixtapeWavDepth } from '@shared/mixtapeWav'
import { encodeAudioBufferToWav } from './mixtapeWavEncoder'
import {
  streamMixEntries,
  type RenderPart,
  type SampleExport,
  type StreamMix
} from './mixtapeStreamRender'
import { stemSources, stemBusLevels } from './timelineStemResidual'
import { prepareAuditionStems } from './timelineStemWindows'
import { prepareStudioEntry, studioGraphError } from './studioVstAudio'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { connectTimelineTrackEffects } from './timelineOutputEffects'
import { ensureTimelineEffectModules, studioFxPrerollStart } from './timelineStudioTransitionFx'
import { scheduleSampleFades } from './timelineSampleFades'
import { resolveEntryStemIds } from './timelineSampleClips'
import { applyTimelineTransportSync } from '@renderer/composables/mixtape/timelineTransportSync'
import { resolveStretchWorkerCount } from '@renderer/composables/mixtape/mixtapeStretchPool'
import { t } from '@renderer/utils/translate'
import {
  createTransportBufferSource,
  type TransportPlayableAudioContext,
  type TransportPlayableSource
} from '@renderer/composables/mixtape/timelineTransportPlayableSource'
import { clampTempo } from '@renderer/composables/mixtape/timelineTransportR3Source'
import { createTransportPlanBuffer } from '@renderer/composables/mixtape/timelineTransportR3Plan'
import {
  entryHasExactEnd,
  resolveEntryPlaybackOffsetPlanSec,
  resolveEntryPlaybackOffsetSourceSec
} from '@renderer/composables/mixtape/timelineTransportPositionMapping'
import {
  createMixtapeTempoProbe,
  type MixtapeTempoProbe
} from '@renderer/composables/mixtape/mixtapeTempoProbe'
import type { TransportSyncNode } from '@renderer/composables/mixtape/timelineTransportSync'
import type { MixtapeEnvelopeParamId, MixtapeTrack } from '@renderer/composables/mixtape/types'
import type {
  TransportEntry,
  TransportAudioRef,
  TransportStemId
} from '@renderer/composables/mixtape/timelineTransportAudioData'
import type {
  TrackGraphNode,
  TrackStemGraphNode
} from '@renderer/composables/mixtape/timelineTransportPlaybackNodes'
import {
  renderMixtapeDeferredSources,
  type DeferredOutputSource
} from '@renderer/composables/mixtape/mixtapeDeferredStretch'
import {
  buildMixtapeOutputProgressPlan,
  estimateMixtapeOutputStageMs,
  type MixtapeOutputProgressBand
} from '@renderer/composables/mixtape/mixtapeOutputProgressPlan'
import {
  entryAudibleEndSec,
  sampleEffectPrerollStart,
  trimRenderedPreroll
} from './timelineSampleEffects'
import { applyStudioMasterToBuffer } from './mixtapeStudioMasterAudio'
import { prepareStudioLoudness, readStudioMaster } from './mixtapeStudioMasterState'
import type { MixtapeStudioMaster } from '@shared/mixtapeStudioMaster'

export type MixtapeOutputProgressPayload = {
  stageKey: string
  done: number
  total: number
  percent: number
}

export type MixtapeRenderedWavResult = {
  wavBytes: Uint8Array
  durationSec: number
  sampleRate: number
  channels: number
  trackCount: number
}

export type RenderTransportEntry = TransportEntry

type RenderOptions = {
  part?: RenderPart
  bitDepth?: MixtapeWavDepth
  sampleId?: string
  selectionClip?: MixtapeSampleClip
  onProgress?: (payload: MixtapeOutputProgressPayload) => void
  shouldAbort?: () => boolean
  skipSampleAudio?: (entry: TransportEntry) => boolean
  auditionMaster?: MixtapeStudioMaster
}

type MixRange = {
  bounce?: import('./sampleBounce').SampleBounceMode
  sampleRate?: number
  positions?: ReadonlyMap<string, number>
  previewSample?: MixtapeSampleClip[]
  start: number
  end: number
  trackIds: string[]
  trackOverrides?: ReadonlyMap<string, MixtapeTrack>
}

type TimelineTransportRenderWavCtx = {
  buildTransportPlaybackEntries: (
    trackIds: ReadonlySet<string>,
    previewSample?: MixRange['previewSample'],
    windowPreview?: boolean,
    positions?: ReadonlyMap<string, number>,
    trackOverrides?: MixRange['trackOverrides']
  ) => ReturnType<TimelineTransportRenderWavCtx['buildTransportEntries']>
  t: (key: string, payload?: Record<string, unknown>) => string
  buildTransportEntries: (
    exportProfile?: MixtapeStemProfile,
    sample?: SampleExport
  ) => {
    entries: RenderTransportEntry[]
    missingDurationCount: number
    stemNotReadyCount: number
    missingStemAssetCount: number
    decodeFailedCount: number
  }
  releaseStreamEntry: (entry: TransportEntry) => void
  isSampleMuted: (id: string) => boolean
  readTransportBufferCache: (filePath: string) => AudioBuffer | null
  ensureDecodedTransportEntry: (entry: TransportEntry, stemMode?: boolean) => Promise<void>
  ensureDecodedAudioRef: (ref: TransportAudioRef) => Promise<void>
  ensureDecodedStemAudio?: unknown
  getTransportAudioContext: () => AudioContext | null
  clampNumber: (value: number, min: number, max: number) => number
  resolveEntryEqDbValue: (
    entry: TransportEntry,
    param: 'high' | 'mid' | 'low',
    timelineOffsetSec: number
  ) => number
  resolveEntryEnvelopeValue: (
    entry: TransportEntry,
    param: MixtapeEnvelopeParamId,
    timelineOffsetSec: number
  ) => number
  isStemMode: () => boolean
  applyTransportMixParamsAtTimelineSec: (
    timelineSec: number,
    options?: {
      nodes?: TrackGraphNode[]
      audioCtx?: BaseAudioContext | null
      automationAtSec?: number
    }
  ) => void
  resolveStemIdsForMode: () => TransportStemId[]
  mirrorTransportStemPlaybackRates: (
    nodes: TrackGraphNode[],
    audioCtx: BaseAudioContext | null,
    automationAtSec?: number
  ) => void
}

export const createTimelineTransportRenderWavModule = (ctx: TimelineTransportRenderWavCtx) => {
  const {
    t,
    buildTransportEntries,
    readTransportBufferCache,
    ensureDecodedTransportEntry,
    getTransportAudioContext,
    clampNumber,
    resolveEntryEqDbValue,
    resolveEntryEnvelopeValue,
    isStemMode,
    applyTransportMixParamsAtTimelineSec,
    resolveStemIdsForMode,
    mirrorTransportStemPlaybackRates
  } = ctx

  const SCHEDULING_PROGRESS_STEP = 20
  const SCHEDULING_YIELD_INTERVAL_MS = 12
  // 进度区间按真实耗时占比分配：并行拉伸与离线混音是两大头，解码/调度/编码是零头。
  // 进度条只用两个固定锚点：准备阶段占 1%，剩余 5%→96% 由各阶段按预估耗时比例瓜分，
  // 最后 96%→100% 是交给主进程写盘。各阶段的宽度不再是写死的常数（见
  // mixtapeOutputProgressPlan，速率来自 tmp/r3-parity 的实测）。
  const PROGRESS_PREPARE = 1
  const PROGRESS_DECODE_START = 5
  const PROGRESS_ENCODE_END = 96
  const RENDER_CHECKPOINT_MIN_COUNT = 8
  const RENDER_CHECKPOINT_MAX_COUNT = 120
  const isStemMixMode = (): boolean => Boolean(isStemMode?.())
  const resolveStemIds = (): TransportStemId[] => resolveStemIdsForMode() as TransportStemId[]

  const getNowMs = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now()

  const throwIfAborted = (shouldAbort?: () => boolean) => {
    if (shouldAbort?.()) throw new Error('mixtape.outputCancelled')
  }

  const resolveRenderCheckpointCount = (durationSec: number) => {
    const byInterval = Math.round(durationSec / 3)
    return Math.max(RENDER_CHECKPOINT_MIN_COUNT, Math.min(RENDER_CHECKPOINT_MAX_COUNT, byInterval))
  }

  const yieldMainThread = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

  const resolveOutputChannels = (_entries: RenderTransportEntry[]) => 2

  const resolveOutputSampleRate = (entries: RenderTransportEntry[]) => {
    const activeTransportSampleRate = Number(getTransportAudioContext()?.sampleRate || 0)
    if (Number.isFinite(activeTransportSampleRate) && activeTransportSampleRate > 0) {
      return activeTransportSampleRate
    }
    for (const entry of entries) {
      if (entry.stemAudioById || isStemMixMode()) {
        for (const stemId of resolveStemIds()) {
          const sampleRate = Number(entry.stemAudioById?.[stemId]?.audioBuffer?.sampleRate || 0)
          if (Number.isFinite(sampleRate) && sampleRate > 0) {
            return sampleRate
          }
        }
      } else {
        const sampleRate = Number(entry.audioRef?.audioBuffer?.sampleRate || 0)
        if (Number.isFinite(sampleRate) && sampleRate > 0) {
          return sampleRate
        }
      }
    }
    try {
      const context = new AudioContext()
      const sampleRate = Number(context.sampleRate) || 44100
      void context.close().catch(() => {})
      return sampleRate
    } catch {
      return 44100
    }
  }

  const scheduleOfflineAutomation = async (params: {
    part?: RenderPart
    nodes: TrackGraphNode[]
    durationSec: number
    timelineOriginSec: number
    offlineCtx: OfflineAudioContext
    emitProgress: (payload: MixtapeOutputProgressPayload) => void
    progressStart: number
    progressEnd: number
    shouldAbort?: () => boolean
  }) => {
    const {
      nodes,
      durationSec,
      timelineOriginSec,
      offlineCtx,
      emitProgress,
      progressStart,
      progressEnd,
      shouldAbort
    } = params
    let masterTrackId = ''
    const stepSec = 1 / 120
    const totalSteps = Math.max(1, Math.ceil(durationSec / stepSec))
    const schedulingNodes = nodes as unknown as TransportSyncNode[]
    let lastYieldAt = getNowMs()
    if (params.part) {
      const origin = timelineOriginSec
      for (const node of nodes) {
        const voices = node.stemNodes.length ? node.stemNodes.map((s) => s.source) : [node.source]
        for (const target of params.part.targets)
          for (const voice of voices)
            voice.playbackRate.setTargetAtTime(
              target.value,
              Math.max(0, target.time - origin),
              target.timeConstant
            )
      }
    }
    const firstTick = params.part ? Math.ceil(timelineOriginSec / stepSec - 1e-8) : 0
    for (let step = 0; step <= totalSteps; step += 1) {
      const renderSec = Math.min(
        durationSec,
        Math.max(0, params.part ? (firstTick + step) * stepSec - timelineOriginSec : step * stepSec)
      )
      const timelineSec = timelineOriginSec + renderSec
      applyTransportMixParamsAtTimelineSec(timelineSec, {
        nodes,
        audioCtx: offlineCtx,
        automationAtSec: renderSec
      })
      if (!params.part) {
        const syncResult = applyTimelineTransportSync({
          nodes: schedulingNodes,
          timelineSec,
          masterTrackId,
          audioCtx: offlineCtx,
          automationAtSec: renderSec
        })
        masterTrackId = syncResult.masterTrackId
        mirrorTransportStemPlaybackRates(nodes, offlineCtx, renderSec)
      }
      if (step % SCHEDULING_PROGRESS_STEP === 0 || step === totalSteps) {
        emitProgress({
          stageKey: 'mixtape.outputProgressScheduling',
          done: step,
          total: totalSteps,
          percent: Math.round(
            progressStart + (step / Math.max(1, totalSteps)) * (progressEnd - progressStart)
          )
        })
      }
      if (step >= totalSteps) continue
      throwIfAborted(shouldAbort)
      if (getNowMs() - lastYieldAt < SCHEDULING_YIELD_INTERVAL_MS) continue
      await yieldMainThread()
      lastYieldAt = getNowMs()
    }
  }

  const emitEncodeProgress = (
    emitProgress: (payload: MixtapeOutputProgressPayload) => void,
    doneFrames: number,
    totalFrames: number,
    lastPercentRef: { value: number },
    band: MixtapeOutputProgressBand
  ) => {
    const ratio = totalFrames > 0 ? doneFrames / Math.max(1, totalFrames) : 1
    const percent = Math.round(band.start + clampNumber(ratio, 0, 1) * (band.end - band.start))
    if (percent <= lastPercentRef.value) return
    lastPercentRef.value = percent
    emitProgress({
      stageKey: 'mixtape.outputProgressEncoding',
      done: percent,
      total: 100,
      percent
    })
  }

  const buildOutputTrackNodes = async (
    offlineCtx: OfflineAudioContext,
    entries: RenderTransportEntry[],
    timelineOriginSec: number,
    useStemMode: boolean,
    shouldAbort?: () => boolean,
    skipSampleAudio?: RenderOptions['skipSampleAudio']
  ): Promise<{ nodes: TrackGraphNode[]; deferred: DeferredOutputSource[] }> => {
    const nodes: TrackGraphNode[] = []
    const deferred: DeferredOutputSource[] = []
    const createdSources = new Set<TransportPlayableSource>()
    const stemIds = resolveStemIds()
    const playableCtx = offlineCtx as TransportPlayableAudioContext

    const trackSource = (source: TransportPlayableSource) => {
      createdSources.add(source)
      return source
    }

    const sourceOffset = (entry: RenderTransportEntry, usesPlan: boolean) => {
      const offset = Math.max(0, timelineOriginSec - entry.startSec)
      if (usesPlan) return resolveEntryPlaybackOffsetPlanSec(entry, offset)
      const source =
        offset > 0 ? resolveEntryPlaybackOffsetSourceSec(entry, offset) : entry.sourceOffsetSec
      return Math.max(0, source - (entry.windowOrigin ?? 0))
    }
    const stopTime = (entry: RenderTransportEntry) =>
      Math.min(
        offlineCtx.length / offlineCtx.sampleRate,
        entry.startSec -
          timelineOriginSec +
          (entryHasExactEnd(entry) ? entry.duration : Math.max(0.02, entry.duration) + 0.02)
      )

    // master-tempo 轨道：先用记录桩占位，拉伸在 Worker 池里跑完后由 attach 换成真实源。
    const createDeferredSource = (
      entry: RenderTransportEntry,
      buffer: AudioBuffer,
      destination: AudioNode,
      key: string,
      attach: (source: TransportPlayableSource) => void
    ) => {
      const planBuffer = createTransportPlanBuffer(playableCtx, buffer, entry.playbackSequence)
      const usesPlan = Boolean(
        entry.playbackSequence?.segments && entry.playbackSequence.segments.length > 1
      )
      const offsetSec = sourceOffset(entry, usesPlan)
      const initialTempo = clampTempo(entry.tempoRatio)
      const probe = createMixtapeTempoProbe({ buffer: planBuffer, initialTempo })
      deferred.push({
        key,
        entry,
        planBuffer,
        offsetSec,
        initialTempo,
        probe,
        destination,
        attach,
        startTimeSec: Math.max(0, entry.startSec - timelineOriginSec),
        stopTimeSec: stopTime(entry)
      })
      return trackSource(probe.source)
    }

    const createImmediateSource = async (
      entry: RenderTransportEntry,
      buffer: AudioBuffer
    ): Promise<TransportPlayableSource> => {
      let source: TransportPlayableSource
      if (entry.playbackSequence?.segments && entry.playbackSequence.segments.length > 1) {
        source = createTransportBufferSource(
          playableCtx,
          createTransportPlanBuffer(playableCtx, buffer, entry.playbackSequence)
        )
        source.startOffsetKind = 'plan'
      } else {
        source = createTransportBufferSource(playableCtx, buffer)
      }
      return trackSource(source)
    }

    try {
      for (const planned of entries) {
        if (skipSampleAudio?.(planned)) continue
        if (
          (useStemMode || planned.rangeStems || planned.studioStem) &&
          !planned.sampleClip &&
          planned.audioRef &&
          !planned.audioRef.audioBuffer
        )
          await ctx.ensureDecodedAudioRef(planned.audioRef)
        const entry = await prepareStudioEntry(planned, shouldAbort)
        if (planned.originalOnly || planned.stemAudioById || useStemMode) {
          const stemAudios = stemSources(entry, stemIds)
          if (!stemAudios.length) continue
          const stemBus = offlineCtx.createGain()
          const volume = offlineCtx.createGain()
          const gain = offlineCtx.createGain()

          const initialTimelineSec = timelineOriginSec
          const initialLocalSec = Math.max(0, initialTimelineSec - entry.startSec)
          volume.gain.value = resolveEntryEnvelopeValue(entry, 'volume', initialLocalSec)
          scheduleSampleFades(
            entry,
            volume.gain,
            Math.max(0, entry.startSec - timelineOriginSec),
            initialLocalSec
          )
          gain.gain.value = resolveEntryEnvelopeValue(entry, 'gain', initialLocalSec)
          stemBus.gain.value = 1
          const { input, eq, outputEffects, sourceInput } = connectTimelineTrackEffects(
            entry,
            volume,
            gain,
            offlineCtx.destination,
            entry.rangeEq || entry.studioStem
              ? (band) => resolveEntryEqDbValue(entry, band, initialLocalSec)
              : undefined
          )
          stemBus.connect(input)
          outputEffects?.schedule(Math.max(0, entry.startSec - timelineOriginSec), initialLocalSec)

          const stemNodes: TrackStemGraphNode[] = []
          const gains = stemBusLevels(
            stemAudios.map((s) => s.stemId),
            (id) => resolveEntryEnvelopeValue(entry, id, initialLocalSec)
          )
          for (const [index, stemAudio] of stemAudios.entries()) {
            const stemGain = offlineCtx.createGain()
            stemGain.gain.value = gains[index]
            stemGain.connect(stemBus)
            const stemNode = {
              stemId: stemAudio.stemId,
              stemGain
            } as TrackStemGraphNode
            const buffer = stemAudio.audioBuffer!
            const target = sourceInput(stemGain, buffer)
            if (needsPitchProcessor(entry)) {
              stemNode.source = createDeferredSource(
                entry,
                buffer,
                target,
                `${entry.trackId}::${stemAudio.stemId}`,
                (attached) => {
                  stemNode.source = attached
                }
              )
            } else {
              const source = await createImmediateSource(entry, buffer)
              source.playbackRate.value = entry.tempoRatio
              source.connect(target)
              await source.start(
                Math.max(0, entry.startSec - timelineOriginSec),
                sourceOffset(entry, source.startOffsetKind === 'plan')
              )
              source.stop(stopTime(entry))
              stemNode.source = source
            }
            stemNodes.push(stemNode)
          }
          const primaryStemNode = stemNodes[0]
          if (!primaryStemNode) continue

          nodes.push({
            trackId: entry.trackId,
            entry,
            source: primaryStemNode.source,
            stemNodes,
            stemBus,
            eqHigh: eq?.eqHigh ?? null,
            eqMid: eq?.eqMid ?? null,
            eqLow: eq?.eqLow ?? null,
            volume,
            gain,
            outputEffects
          })
          continue
        }

        const audioBuffer = entry.audioRef?.audioBuffer
        if (!audioBuffer) continue

        const volume = offlineCtx.createGain()
        const gain = offlineCtx.createGain()
        const initialTimelineSec = timelineOriginSec
        const initialLocalSec = Math.max(0, initialTimelineSec - entry.startSec)
        const { input, eq, outputEffects } = connectTimelineTrackEffects(
          entry,
          volume,
          gain,
          offlineCtx.destination,
          (band) => resolveEntryEqDbValue(entry, band, initialLocalSec)
        )
        const { eqLow, eqMid, eqHigh } = eq!
        volume.gain.value = resolveEntryEnvelopeValue(entry, 'volume', initialLocalSec)
        scheduleSampleFades(
          entry,
          volume.gain,
          Math.max(0, entry.startSec - timelineOriginSec),
          initialLocalSec
        )
        gain.gain.value = resolveEntryEnvelopeValue(entry, 'gain', initialLocalSec)

        outputEffects?.schedule(Math.max(0, entry.startSec - timelineOriginSec), initialLocalSec)

        const node: TrackGraphNode = {
          trackId: entry.trackId,
          entry,
          source: null as unknown as TransportPlayableSource,
          stemNodes: [],
          stemBus: null,
          eqHigh,
          eqMid,
          eqLow,
          volume,
          gain,
          outputEffects
        }

        if (needsPitchProcessor(entry)) {
          const source = createDeferredSource(
            entry,
            audioBuffer,
            input,
            entry.trackId,
            (attached) => {
              node.source = attached
            }
          )
          node.source = source
        } else {
          const source = await createImmediateSource(entry, audioBuffer)
          source.playbackRate.value = entry.tempoRatio
          source.connect(input)
          await source.start(
            Math.max(0, entry.startSec - timelineOriginSec),
            sourceOffset(entry, source.startOffsetKind === 'plan')
          )
          source.stop(stopTime(entry))
          node.source = source
        }

        nodes.push(node)
      }
    } catch (error) {
      for (const source of createdSources) {
        try {
          source.disconnect()
        } catch {}
      }
      throw error
    }
    return { nodes, deferred }
  }

  const disposeOutputTrackNodes = (nodes: TrackGraphNode[]) => {
    const disposedSources = new Set<TransportPlayableSource>()
    for (const node of nodes) {
      node.outputEffects?.disconnect()
      const sources = node.stemNodes.length
        ? node.stemNodes.map((stemNode) => stemNode.source)
        : [node.source]
      for (const source of sources) {
        if (!source || disposedSources.has(source)) continue
        disposedSources.add(source)
        try {
          source.disconnect()
        } catch {}
      }
    }
  }

  const renderMixedAudio = async (options?: RenderOptions, range?: MixRange) => {
    const stemMode =
      !!options?.part?.entry.stemAudioById || !!options?.part?.entry.originalOnly || isStemMixMode()
    const shouldAbort = options?.shouldAbort
    const emitProgress = (payload: MixtapeOutputProgressPayload) => {
      options?.onProgress?.(payload)
    }
    emitProgress({
      stageKey: 'mixtape.outputProgressPreparing',
      done: PROGRESS_PREPARE,
      total: 100,
      percent: PROGRESS_PREPARE
    })

    const plan = options?.part
      ? {
          entries: [options.part.entry],
          missingDurationCount: 0,
          stemNotReadyCount: 0,
          missingStemAssetCount: 0
        }
      : range
        ? ctx.buildTransportPlaybackEntries(
            new Set(range.trackIds),
            range.previewSample,
            !options?.sampleId,
            range.positions,
            range.trackOverrides
          )
        : buildTransportEntries()
    if (range?.bounce) {
      const end = Math.max(...plan.entries.map(entryAudibleEndSec))
      if (end - range.start > 360) throw Error(t('mixtape.studio.bounceTooLong'))
      range = { ...range, end }
    }
    const requestedStart = range?.start
    if (range && options?.skipSampleAudio) {
      const start = range.start
      const from = plan.entries.reduce(
        (earliest, entry) =>
          options.skipSampleAudio?.(entry)
            ? earliest
            : Math.min(
                earliest,
                sampleEffectPrerollStart(entry, start),
                studioFxPrerollStart(entry, start)
              ),
        start
      )
      range = { ...range, start: from }
    }
    const entries = options?.part
      ? [options.part.entry]
      : range
        ? plan.entries.filter(
            (entry) => entry.startSec < range.end && entryAudibleEndSec(entry) > range.start
          )
        : plan.entries
    if (
      range &&
      !range.positions &&
      range.trackIds.some(
        (id) => !entries.some((entry) => entry.trackId === id || entry.echoTap?.sourceId === id)
      )
    ) {
      throw new Error(t('mixtape.transportNoPlayableTracks'))
    }
    if (!entries.length) {
      throw new Error(t('mixtape.outputNoTracks'))
    }
    await prepareStudioLoudness(entries, options?.auditionMaster)
    throwIfAborted(shouldAbort)
    if (!range && plan.missingDurationCount > 0) {
      throw new Error(t('mixtape.transportMissingDuration', { count: plan.missingDurationCount }))
    }
    const useWindow = range && !options?.sampleId && entries.some((entry) => entry.windowSource)
    assertStudioStemReady(plan)
    if (range && useWindow) {
      await prepareAuditionStems(entries, range, shouldAbort, resolveEntryEnvelopeValue)
      throwIfAborted(shouldAbort)
    }
    const needsSeparatedAudio = stemMode && options?.selectionClip?.kind !== 'full'
    if (!useWindow && needsSeparatedAudio && plan.stemNotReadyCount > 0) {
      throw new Error(t('mixtape.stemNotReadyForExport', { count: plan.stemNotReadyCount }))
    }
    if (!useWindow && needsSeparatedAudio && plan.missingStemAssetCount > 0) {
      throw new Error(t('mixtape.stemNotReadyForExport', { count: plan.missingStemAssetCount }))
    }

    // 进度条各段宽度按「预估耗时」分配，不再写死常数。这里只有解码前已知的信息：
    // 时间线总长、轨道数、worker 数；曲线节点数要等建图后才知道，先按轨道总数取上界，
    // 多估一点只会让曲线段略宽，不会让进度条倒退。
    const estimatedTimelineSec = entries.reduce(
      (max, entry) => Math.max(max, (Number(entry.startSec) || 0) + (Number(entry.duration) || 0)),
      0
    )
    let progressPlan = buildMixtapeOutputProgressPlan(
      estimateMixtapeOutputStageMs({
        durationSec: estimatedTimelineSec,
        trackCount: entries.length,
        curveTrackCount: entries.length,
        workerCount: resolveStretchWorkerCount(entries.length)
      }),
      { start: PROGRESS_DECODE_START, end: PROGRESS_ENCODE_END }
    )

    const decodeQueue: TransportEntry[] = []
    const requiredStemIds = resolveStemIds()
    for (const entry of entries) {
      const refs =
        entry.stemAudioById || stemMode
          ? Object.values(entry.stemAudioById ?? {})
          : entry.audioRef
            ? [entry.audioRef]
            : []
      for (const ref of refs) {
        if (!entry.windowSource && !ref.audioBuffer) {
          ref.audioBuffer = readTransportBufferCache(ref.filePath)
        }
      }
      if (refs.some((ref) => !ref.audioBuffer)) decodeQueue.push(entry)
    }

    const decodeTotal = Math.max(1, decodeQueue.length)
    emitProgress({
      stageKey: 'mixtape.outputProgressDecoding',
      done: 0,
      total: decodeTotal,
      percent: progressPlan.decode.start
    })
    if (decodeQueue.length > 0) {
      let decodeDone = 0
      const workerCount = Math.max(1, Math.min(3, decodeQueue.length))
      let cursor = 0
      let failCount = 0
      const workers = Array.from({ length: workerCount }, async () => {
        while (true) {
          if (shouldAbort?.()) return
          const currentIndex = cursor
          cursor += 1
          if (currentIndex >= decodeQueue.length) return
          const entry = decodeQueue[currentIndex]
          try {
            await ensureDecodedTransportEntry(entry, stemMode)
          } catch (error) {
            console.error('[mixtape-output] decode failed:', entry.filePath, error)
            failCount += 1
          } finally {
            decodeDone += 1
            emitProgress({
              stageKey: 'mixtape.outputProgressDecoding',
              done: decodeDone,
              total: decodeTotal,
              percent: Math.round(
                progressPlan.decode.start +
                  (decodeDone / decodeTotal) * (progressPlan.decode.end - progressPlan.decode.start)
              )
            })
          }
        }
      })
      await Promise.all(workers)
      if (shouldAbort?.()) throw new Error('mixtape.outputCancelled')
      if (failCount > 0) {
        throw new Error(t('mixtape.transportDecodeFailed', { count: failCount }))
      }
    }

    const playableEntries = entries.filter((entry) =>
      entry.originalOnly || entry.stemAudioById || stemMode
        ? resolveEntryStemIds(entry, requiredStemIds).every(
            (stemId) => !!entry.stemAudioById?.[stemId]?.audioBuffer
          )
        : Boolean(entry.audioRef?.audioBuffer)
    )
    if (playableEntries.length !== entries.length) {
      throw Error(
        t('mixtape.transportDecodeFailed', { count: entries.length - playableEntries.length })
      )
    }
    const timelineOriginSec =
      options?.part?.start ??
      range?.start ??
      playableEntries.reduce((min, entry) => Math.min(min, Number(entry.startSec) || 0), 0)
    const durationSec = options?.part
      ? options.part.end - options.part.start
      : range
        ? range.end - range.start
        : playableEntries.reduce(
            (max, entry) => Math.max(max, entryAudibleEndSec(entry) - timelineOriginSec),
            0
          )
    if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) {
      throw new Error(t('mixtape.transportNoPlayableTracks'))
    }

    const sampleRate =
      options?.part?.sampleRate ?? range?.sampleRate ?? resolveOutputSampleRate(playableEntries)
    const outputChannels = resolveOutputChannels(playableEntries)
    const frameCount = Math.max(1, Math.ceil(durationSec * sampleRate))
    const offlineCtx = new OfflineAudioContext(outputChannels, frameCount, sampleRate)
    const playableCtx = offlineCtx as TransportPlayableAudioContext
    let nodes: TrackGraphNode[] = []
    let deferred: DeferredOutputSource[]
    try {
      await Promise.all(
        playableEntries.map((entry) => ensureTimelineEffectModules(offlineCtx, entry))
      )
      const graph = await buildOutputTrackNodes(
        offlineCtx,
        playableEntries,
        timelineOriginSec,
        stemMode,
        shouldAbort,
        options?.skipSampleAudio
      )
      nodes = graph.nodes
      deferred = graph.deferred
      // 建图后才知道真正要走 Worker 池的轨道数、以及真实的 render 总长，用它们重算
      // 剩余阶段的宽度。解码段已经走完，所以新区间从它的右端开始接。
      progressPlan = buildMixtapeOutputProgressPlan(
        estimateMixtapeOutputStageMs({
          durationSec,
          trackCount: playableEntries.length,
          curveTrackCount: deferred.length,
          workerCount: resolveStretchWorkerCount(deferred.length)
        }),
        { start: progressPlan.decode.end, end: PROGRESS_ENCODE_END }
      )
    } catch (error) {
      disposeOutputTrackNodes(nodes)
      throwIfAborted(shouldAbort)
      console.error('[mixtape-output] track graph initialisation failed, export aborted', error)
      throw new Error(studioGraphError(error, t), { cause: error })
    }

    try {
      throwIfAborted(shouldAbort)
      emitProgress({
        stageKey: 'mixtape.outputProgressScheduling',
        done: 0,
        total: 100,
        percent: progressPlan.schedule.start
      })
      await scheduleOfflineAutomation({
        part: options?.part,
        nodes,
        durationSec,
        timelineOriginSec,
        offlineCtx,
        emitProgress,
        progressStart: progressPlan.schedule.start,
        progressEnd: progressPlan.schedule.end,
        shouldAbort
      })

      await renderMixtapeDeferredSources({
        offlineCtx,
        playableCtx,
        frameCount,
        outputSampleRate: sampleRate,
        nodes,
        deferred,
        emitProgress,
        shouldAbort,
        clampNumber,
        progressBand: {
          start: progressPlan.curve.start,
          curveEnd: progressPlan.stretch.start,
          end: progressPlan.stretch.end
        }
      })

      const renderSecondsTotal = Math.max(1, Math.round(durationSec))
      emitProgress({
        stageKey: 'mixtape.outputProgressRendering',
        done: 0,
        total: renderSecondsTotal,
        percent: progressPlan.render.start
      })
      // startRendering() 本身不提供进度，用 suspend 在时间线上打点，渲染推进到每个点就回报一次真实进度。
      // 取消时不再 resume：离线渲染线程会停在挂起点，立刻把 CPU 让出来，不必等整段混音跑完。
      const abortHandle: { reject: ((error: Error) => void) | null } = { reject: null }
      const abortPromise = new Promise<never>((_resolve, reject) => {
        abortHandle.reject = reject
      })
      const abandonRender = () => {
        abortHandle.reject?.(new Error('mixtape.outputCancelled'))
        abortHandle.reject = null
      }
      // 渲染线程一次要跑几十秒音频才到下一个打点，靠打点感知取消太慢，单独轮询让取消即时生效。
      const abortPoller =
        typeof window !== 'undefined' && shouldAbort
          ? window.setInterval(() => {
              if (shouldAbort()) abandonRender()
            }, 200)
          : null
      if (options?.onProgress && typeof offlineCtx.suspend === 'function') {
        const checkpointCount = resolveRenderCheckpointCount(durationSec)
        for (let index = 1; index <= checkpointCount; index += 1) {
          const checkpointSec = (durationSec * index) / (checkpointCount + 1)
          if (!(checkpointSec > 0) || checkpointSec >= durationSec) continue
          void offlineCtx
            .suspend(checkpointSec)
            .then(() => {
              if (shouldAbort?.()) {
                abandonRender()
                return
              }
              const ratio = clampNumber(checkpointSec / durationSec, 0, 1)
              emitProgress({
                stageKey: 'mixtape.outputProgressRendering',
                done: Math.min(renderSecondsTotal, Math.round(checkpointSec)),
                total: renderSecondsTotal,
                percent: Math.round(
                  progressPlan.render.start +
                    ratio * (progressPlan.render.end - progressPlan.render.start)
                )
              })
              return offlineCtx.resume()
            })
            .catch(() => {})
        }
      }
      let renderedBuffer: AudioBuffer | null = null
      try {
        renderedBuffer = await Promise.race([offlineCtx.startRendering(), abortPromise])
      } finally {
        if (abortPoller !== null) window.clearInterval(abortPoller)
      }
      if (shouldAbort?.()) {
        throw new Error('mixtape.outputCancelled')
      }
      if (!renderedBuffer) {
        throw new Error(t('mixtape.outputProgressFailed'))
      }
      if (options?.auditionMaster)
        renderedBuffer = await applyStudioMasterToBuffer(
          renderedBuffer,
          shouldAbort ?? (() => false),
          options.auditionMaster,
          timelineOriginSec,
          entries.find((e) => !e.sampleClip && e.bpm > 0)?.bpm ?? 120
        )
      emitProgress({
        stageKey: 'mixtape.outputProgressRendering',
        done: renderSecondsTotal,
        total: renderSecondsTotal,
        percent: progressPlan.render.end
      })

      return {
        renderedBuffer:
          requestedStart === undefined || requestedStart === timelineOriginSec
            ? renderedBuffer
            : trimRenderedPreroll(renderedBuffer, requestedStart - timelineOriginSec),
        progressPlan,
        durationSec,
        outputChannels,
        trackCount: new Set(
          playableEntries.map((entry) => entry.echoTap?.sourceId ?? entry.trackId)
        ).size
      }
    } finally {
      disposeOutputTrackNodes(nodes)
    }
  }

  const isMutedSample = (entry: TransportEntry) =>
    ctx.isSampleMuted(entry.echoTap?.sourceId ?? entry.trackId)

  function assertStudioStemReady(plan: {
    stemNotReadyCount: number
    missingStemAssetCount: number
  }) {
    const count = plan.stemNotReadyCount + plan.missingStemAssetCount
    if (count > 0) throw Error(t('mixtape.stemNotReadyForExport', { count }))
  }

  const renderMixRange = async (range: MixRange, shouldAbort: () => boolean) => {
    if (range.bounce) {
      // Solo/mute belongs to monitoring. Always include all explicitly selected clips and FX tails.
      const auditionMaster = range.bounce === 'master' ? await readStudioMaster() : undefined
      return (await renderMixedAudio({ shouldAbort, auditionMaster }, range)).renderedBuffer
    }
    const auditionMaster = await readStudioMaster()
    return (
      await renderMixedAudio({ shouldAbort, skipSampleAudio: isMutedSample, auditionMaster }, range)
    ).renderedBuffer
  }

  const renderMixtapeOutputWav = async (
    options?: RenderOptions
  ): Promise<MixtapeRenderedWavResult> => {
    let range: MixRange | undefined
    if (options?.sampleId) {
      const id = `sample:${options.sampleId}`
      const previewSample = options.selectionClip ? [options.selectionClip] : undefined
      const plan = ctx.buildTransportPlaybackEntries(new Set([id]), previewSample)
      const entry = plan.entries.find((entry) => entry.trackId === id)
      if (!entry) throw new Error(t('mixtape.transportNoPlayableTracks'))
      range = {
        previewSample,
        start: entry.startSec,
        end: Math.max(...plan.entries.map(entryAudibleEndSec)),
        trackIds: [id]
      }
    }
    const { renderedBuffer, progressPlan, durationSec, outputChannels, trackCount } =
      await renderMixedAudio(options, range)
    const emitProgress = (payload: MixtapeOutputProgressPayload) => options?.onProgress?.(payload)
    const shouldAbort = options?.shouldAbort
    emitProgress({
      stageKey: 'mixtape.outputProgressEncoding',
      done: progressPlan.encode.start,
      total: 100,
      percent: progressPlan.encode.start
    })
    const lastEncodePercentRef = { value: progressPlan.encode.start }
    const wavBytes = await encodeAudioBufferToWav(renderedBuffer, outputChannels, {
      bitDepth: options?.bitDepth,
      onProgress: (doneFrames, totalFrames) =>
        emitEncodeProgress(
          emitProgress,
          doneFrames,
          totalFrames,
          lastEncodePercentRef,
          progressPlan.encode
        ),
      shouldAbort
    })
    emitProgress({
      stageKey: 'mixtape.outputProgressEncoding',
      done: Math.max(progressPlan.encode.end, lastEncodePercentRef.value),
      total: 100,
      percent: Math.max(progressPlan.encode.end, lastEncodePercentRef.value)
    })

    return {
      wavBytes,
      durationSec,
      sampleRate: renderedBuffer.sampleRate,
      channels: outputChannels,
      trackCount
    }
  }

  const stream: StreamMix = async (options) => {
    const { sample } = options
    const profile = options.stemProfile ?? DEFAULT_MIXTAPE_STEM_PROFILE
    const plan = buildTransportEntries(profile, sample)
    assertStudioStemReady(plan)
    if (sample && !plan.entries.some((entry) => entry.trackId === `sample:${sample.id}`))
      throw Error(t('mixtape.transportNoPlayableTracks'))
    if (plan.missingDurationCount)
      throw Error(t('mixtape.transportMissingDuration', { count: plan.missingDurationCount }))
    if (!plan.entries.length) throw Error(t('mixtape.outputNoTracks'))
    await prepareStudioLoudness(plan.entries, options.studioMaster)
    const muted = sample ? undefined : new Set(plan.entries.filter(isMutedSample))
    const rate = resolveOutputSampleRate(plan.entries)
    return streamMixEntries(
      plan.entries,
      rate,
      options,
      async (part) =>
        (
          await renderMixedAudio({
            part:
              isStemMixMode() || part.entry.stemAudioById
                ? await prepareExportVoice(part, options, profile, resolveEntryEnvelopeValue)
                : part,
            shouldAbort: options.shouldAbort,
            onProgress: (p) =>
              options.onProgress({
                ...p,
                percent: Math.min(
                  93,
                  ((plan.entries.indexOf(part.entry) + p.percent / 100) * 94) / plan.entries.length
                )
              })
          })
        ).renderedBuffer,
      ctx.releaseStreamEntry,
      muted
    )
  }
  return { stream, renderMixtapeOutputWav, renderMixRange }
}
