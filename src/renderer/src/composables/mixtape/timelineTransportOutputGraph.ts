import { needsPitchProcessor } from '@shared/mixtapeTrackPitch'
import { stemSources, stemBusLevels } from './timelineStemResidual'
import { prepareStudioEntry } from './studioVstAudio'
import { connectTimelineTrackEffects } from './timelineOutputEffects'
import { scheduleSampleFades } from './timelineSampleFades'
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
import { createMixtapeTempoProbe } from '@renderer/composables/mixtape/mixtapeTempoProbe'
import type { MixtapeEnvelopeParamId } from '@renderer/composables/mixtape/types'
import type {
  TransportEntry,
  TransportAudioRef,
  TransportStemId
} from '@renderer/composables/mixtape/timelineTransportAudioData'
import type {
  TrackGraphNode,
  TrackStemGraphNode
} from '@renderer/composables/mixtape/timelineTransportPlaybackNodes'
import type { DeferredOutputSource } from '@renderer/composables/mixtape/mixtapeDeferredStretch'

export type BuildOutputTrackNodesParams = {
  offlineCtx: OfflineAudioContext
  entries: TransportEntry[]
  timelineOriginSec: number
  useStemMode: boolean
  stemIds: TransportStemId[]
  shouldAbort?: () => boolean
  skipSampleAudio?: (entry: TransportEntry) => boolean
  ensureDecodedAudioRef: (ref: TransportAudioRef) => Promise<void>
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
}

export const buildOutputTrackNodes = async (
  params: BuildOutputTrackNodesParams
): Promise<{ nodes: TrackGraphNode[]; deferred: DeferredOutputSource[] }> => {
  const {
    offlineCtx,
    entries,
    timelineOriginSec,
    useStemMode,
    stemIds,
    shouldAbort,
    skipSampleAudio,
    ensureDecodedAudioRef,
    resolveEntryEqDbValue,
    resolveEntryEnvelopeValue
  } = params
  const nodes: TrackGraphNode[] = []
  const deferred: DeferredOutputSource[] = []
  const createdSources = new Set<TransportPlayableSource>()
  const playableCtx = offlineCtx as TransportPlayableAudioContext

  const trackSource = (source: TransportPlayableSource) => {
    createdSources.add(source)
    return source
  }

  const sourceOffset = (entry: TransportEntry, usesPlan: boolean) => {
    const offset = Math.max(0, timelineOriginSec - entry.startSec)
    if (usesPlan) return resolveEntryPlaybackOffsetPlanSec(entry, offset)
    const source =
      offset > 0 ? resolveEntryPlaybackOffsetSourceSec(entry, offset) : entry.sourceOffsetSec
    return Math.max(0, source - (entry.windowOrigin ?? 0))
  }
  const stopTime = (entry: TransportEntry) =>
    Math.min(
      offlineCtx.length / offlineCtx.sampleRate,
      entry.startSec -
        timelineOriginSec +
        (entryHasExactEnd(entry) ? entry.duration : Math.max(0.02, entry.duration) + 0.02)
    )

  // master-tempo 轨道：先用记录桩占位，拉伸在 Worker 池里跑完后由 attach 换成真实源。
  const createDeferredSource = (
    entry: TransportEntry,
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
    entry: TransportEntry,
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
        await ensureDecodedAudioRef(planned.audioRef)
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

export const disposeOutputTrackNodes = (nodes: TrackGraphNode[]) => {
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
