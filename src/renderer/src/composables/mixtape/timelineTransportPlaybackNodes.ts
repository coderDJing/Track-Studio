import { liveInsertFor, createLiveVstSource } from './studioVstLive'
import { entryHasExactEnd } from './timelineTransportPositionMapping'
import { stemSources, stemBusLevels, type StemBusId } from './timelineStemResidual'
import { connectTimelineOutput, connectTimelineTrackEffects } from './timelineOutputEffects'
import { scheduleSampleFades } from './timelineSampleFades'
import {
  createTransportBufferSource,
  createTransportSequencedBufferSource,
  type TransportPlayableSource
} from './timelineTransportPlayableSource'
import { createTransportR3Source } from './timelineTransportR3Source'
import { resolveTransportEntryPlaybackRate } from './timelineTransportPlaybackRate'
import type { TransportEntry, TransportStemId } from './timelineTransportAudioData'
import { ensureTimelineEffectModules } from './timelineStudioTransitionFx'

export type TrackStemGraphNode = {
  stemId: StemBusId
  source: TransportPlayableSource
  stemGain: GainNode
}

export function disconnectTransportTracks(transportGraphNodes: TrackGraphNode[]) {
  for (const node of transportGraphNodes) {
    try {
      node.source.stop()
      if (!node.stemNodes.length) node.source.disconnect()
    } catch {}
    for (const stemNode of node.stemNodes) {
      try {
        stemNode.source.stop()
      } catch {}
      try {
        stemNode.source.disconnect()
      } catch {}
      try {
        stemNode.stemGain.disconnect()
      } catch {}
    }
    try {
      node.stemBus?.disconnect()
    } catch {}
    try {
      node.eqHigh?.disconnect()
    } catch {}
    try {
      node.eqMid?.disconnect()
    } catch {}
    try {
      node.eqLow?.disconnect()
    } catch {}
    try {
      node.volume.disconnect()
    } catch {}
    try {
      node.gain.disconnect()
      node.outputEffects?.disconnect()
    } catch {}
  }
}

export type TrackGraphNode = {
  trackId: string
  entry: TransportEntry
  source: TransportPlayableSource
  stemNodes: TrackStemGraphNode[]
  stemBus: GainNode | null
  eqHigh: BiquadFilterNode | null
  eqMid: BiquadFilterNode | null
  eqLow: BiquadFilterNode | null
  volume: GainNode
  gain: GainNode
  outputEffects?: ReturnType<typeof connectTimelineOutput>
}

export type TransportPlaybackSourceMode = 'buffer' | 'r3' | 'sequenced-buffer' | 'sequenced-r3'

export type PreparedTransportTrackGraphNode = {
  start: (whenSec: number) => Promise<void>
  dispose: () => void
}

type PrepareTransportTrackGraphNodeParams = {
  entry: TransportEntry
  offsetTimelineSec: number
  offsetPlanSec: number
  offsetSourceSec: number
  transportGraphNodes: TrackGraphNode[]
  isStemMixMode: () => boolean
  resolveStemIdsForMode: () => TransportStemId[]
  ensureTransportAudioContext: (sampleRate?: number) => AudioContext
  resolveTransportOutputNode: (ctx: AudioContext) => AudioNode
  resolvePlaybackSourceMode: (entry: TransportEntry) => TransportPlaybackSourceMode
  resolveEntryEnvelopeValue: (
    entry: TransportEntry,
    param: 'volume' | 'gain' | TransportStemId,
    timelineOffsetSec: number
  ) => number
  resolveEntryEqDbValue: (
    entry: TransportEntry,
    param: 'high' | 'mid' | 'low',
    timelineOffsetSec: number
  ) => number
}

const resolveSourceStartOffset = (params: {
  source: TransportPlayableSource
  entry: TransportEntry
  bufferDuration: number
  offsetPlanSec: number
  offsetSourceSec: number
}) => {
  const { source, entry, bufferDuration, offsetPlanSec, offsetSourceSec } = params
  const baseOffsetSec =
    source.startOffsetKind === 'plan' ? offsetPlanSec : offsetSourceSec - (entry.windowOrigin ?? 0)
  const offsetDuration =
    source.startOffsetKind === 'plan'
      ? Math.max(0, Number(entry.playbackSequence?.totalPlanSec) || 0)
      : Math.max(0, bufferDuration)
  return Math.max(0, Math.min(baseOffsetSec, Math.max(0, offsetDuration - 0.02)))
}

const resolveInitialTempoRatio = (entry: TransportEntry, offsetTimelineSec: number) => {
  const localStartSec = Math.max(0, Number(entry.localStartSec) || 0)
  const localSec = localStartSec + Math.max(0, Number(offsetTimelineSec) || 0)
  return resolveTransportEntryPlaybackRate(entry, localSec)
}

const createPlaybackSource = async (
  ctx: AudioContext,
  buffer: AudioBuffer,
  entry: TransportEntry,
  mode: TransportPlaybackSourceMode
) => {
  const rack = liveInsertFor.get(entry)
  if (rack) return createLiveVstSource(ctx, buffer, entry, mode, rack)
  if (mode === 'sequenced-r3') {
    return await createTransportR3Source(ctx, buffer, entry.playbackSequence, entry)
  }
  if (mode === 'r3') {
    return await createTransportR3Source(ctx, buffer, undefined, entry)
  }
  if (mode === 'sequenced-buffer' && entry.playbackSequence) {
    return createTransportSequencedBufferSource(ctx, buffer, entry.playbackSequence)
  }
  return createTransportBufferSource(ctx, buffer)
}

const disconnectSource = (source: TransportPlayableSource) => {
  try {
    source.disconnect()
  } catch {}
}

function releaseAfterEffectTail(
  source: TransportPlayableSource,
  entry: TransportEntry,
  dispose: () => void
) {
  const tail = entry.effectTailSec ?? 0
  source.onended =
    tail > 0
      ? () => {
          setTimeout(dispose, tail * 1000 + 32)
        }
      : dispose
}

export const prepareTransportTrackGraphNode = async (
  params: PrepareTransportTrackGraphNodeParams
): Promise<PreparedTransportTrackGraphNode | null> => {
  const {
    entry,
    offsetTimelineSec,
    offsetPlanSec,
    offsetSourceSec,
    transportGraphNodes,
    isStemMixMode,
    resolveStemIdsForMode,
    ensureTransportAudioContext,
    resolveTransportOutputNode,
    resolvePlaybackSourceMode,
    resolveEntryEnvelopeValue,
    resolveEntryEqDbValue
  } = params
  const initialTempoRatio = resolveInitialTempoRatio(entry, offsetTimelineSec)
  const mode = resolvePlaybackSourceMode(entry)

  if (entry.originalOnly || entry.stemAudioById || isStemMixMode()) {
    const stemAudios = stemSources(entry, resolveStemIdsForMode())
    const gains = stemBusLevels(
      stemAudios.map((s) => s.stemId),
      (id) => resolveEntryEnvelopeValue(entry, id, offsetTimelineSec)
    )
    if (!stemAudios.length) return null

    const sampleRate = Number(stemAudios[0]?.audioBuffer?.sampleRate || 0) || undefined
    const ctx = ensureTransportAudioContext(sampleRate)
    await ensureTimelineEffectModules(ctx, entry)
    const stemBus = ctx.createGain()
    const volume = ctx.createGain()
    const gain = ctx.createGain()
    volume.gain.value = resolveEntryEnvelopeValue(entry, 'volume', offsetTimelineSec)
    gain.gain.value = resolveEntryEnvelopeValue(entry, 'gain', offsetTimelineSec)
    const { input, eq, outputEffects, sourceInput } = connectTimelineTrackEffects(
      entry,
      volume,
      gain,
      resolveTransportOutputNode(ctx),
      entry.rangeEq || entry.studioStem
        ? (band) => resolveEntryEqDbValue(entry, band, offsetTimelineSec)
        : undefined
    )
    stemBus.connect(input)

    const stemNodes: TrackStemGraphNode[] = []
    try {
      for (const [index, stemAudio] of stemAudios.entries()) {
        const source = await createPlaybackSource(
          ctx,
          stemAudio.audioBuffer as AudioBuffer,
          entry,
          mode
        )
        source.playbackRate.value = initialTempoRatio
        try {
          await source.prepareStart?.(
            resolveSourceStartOffset({
              source,
              entry,
              bufferDuration: Number(source.buffer?.duration || 0),
              offsetPlanSec,
              offsetSourceSec
            })
          )
        } catch (error) {
          disconnectSource(source)
          throw error
        }
        const stemGain = ctx.createGain()
        stemGain.gain.value = gains[index]
        source.connect(sourceInput(stemGain, stemAudio.audioBuffer!))
        stemGain.connect(stemBus)
        stemNodes.push({ stemId: stemAudio.stemId, source, stemGain })
      }
    } catch (error) {
      for (const stemNode of stemNodes) {
        disconnectSource(stemNode.source)
        stemNode.stemGain.disconnect()
      }
      eq?.eqLow.disconnect()
      eq?.eqMid.disconnect()
      eq?.eqHigh.disconnect()
      stemBus.disconnect()
      volume.disconnect()
      gain.disconnect()
      outputEffects?.disconnect()
      throw error
    }

    const primaryStemNode = stemNodes[0]
    if (!primaryStemNode) return null
    const graphNode: TrackGraphNode = {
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
    }
    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      const index = transportGraphNodes.indexOf(graphNode)
      if (index >= 0) transportGraphNodes.splice(index, 1)
      for (const stemNode of stemNodes) {
        disconnectSource(stemNode.source)
        stemNode.stemGain.disconnect()
      }
      eq?.eqLow.disconnect()
      eq?.eqMid.disconnect()
      eq?.eqHigh.disconnect()
      stemBus.disconnect()
      volume.disconnect()
      gain.disconnect()
      outputEffects?.disconnect()
    }
    releaseAfterEffectTail(primaryStemNode.source, entry, dispose)

    return {
      dispose,
      async start(whenSec: number) {
        if (disposed) return
        const safeWhen = Math.max(ctx.currentTime, whenSec)
        outputEffects?.schedule(safeWhen, offsetTimelineSec)
        scheduleSampleFades(entry, volume.gain, safeWhen, offsetTimelineSec)
        const stopAt =
          safeWhen +
          (entryHasExactEnd(entry)
            ? Math.max(0, entry.duration - offsetTimelineSec)
            : Math.max(0.02, entry.duration - offsetTimelineSec) + 0.02)
        transportGraphNodes.push(graphNode)
        const scheduled: Array<void | Promise<void>> = []
        for (const stemNode of stemNodes) {
          const safeOffset = resolveSourceStartOffset({
            source: stemNode.source,
            entry,
            bufferDuration: Number(stemNode.source.buffer?.duration || 0),
            offsetPlanSec,
            offsetSourceSec
          })
          stemNode.source.playbackRate.setTargetAtTime(initialTempoRatio, safeWhen, 0.0001)
          scheduled.push(stemNode.source.start(safeWhen, safeOffset))
          stemNode.source.stop(stopAt)
        }
        await Promise.all(scheduled)
      }
    }
  }

  const audioBuffer = entry.audioRef?.audioBuffer
  if (!audioBuffer) return null
  const ctx = ensureTransportAudioContext(audioBuffer.sampleRate)
  await ensureTimelineEffectModules(ctx, entry)
  const source = await createPlaybackSource(ctx, audioBuffer, entry, mode)
  source.playbackRate.value = initialTempoRatio
  try {
    await source.prepareStart?.(
      resolveSourceStartOffset({
        source,
        entry,
        bufferDuration: audioBuffer.duration,
        offsetPlanSec,
        offsetSourceSec
      })
    )
  } catch (error) {
    disconnectSource(source)
    throw error
  }

  const volume = ctx.createGain()
  const gain = ctx.createGain()
  const { input, eq, outputEffects } = connectTimelineTrackEffects(
    entry,
    volume,
    gain,
    resolveTransportOutputNode(ctx),
    (band) => resolveEntryEqDbValue(entry, band, offsetTimelineSec)
  )
  const { eqLow, eqMid, eqHigh } = eq!
  volume.gain.value = resolveEntryEnvelopeValue(entry, 'volume', offsetTimelineSec)
  gain.gain.value = resolveEntryEnvelopeValue(entry, 'gain', offsetTimelineSec)
  source.connect(input)

  const graphNode: TrackGraphNode = {
    trackId: entry.trackId,
    entry,
    source,
    stemNodes: [],
    stemBus: null,
    eqHigh,
    eqMid,
    eqLow,
    volume,
    gain,
    outputEffects
  }
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    const index = transportGraphNodes.indexOf(graphNode)
    if (index >= 0) transportGraphNodes.splice(index, 1)
    disconnectSource(source)
    eqLow.disconnect()
    eqMid.disconnect()
    eqHigh.disconnect()
    volume.disconnect()
    gain.disconnect()
    outputEffects?.disconnect()
  }
  releaseAfterEffectTail(source, entry, dispose)

  return {
    dispose,
    async start(whenSec: number) {
      if (disposed) return
      const safeWhen = Math.max(ctx.currentTime, whenSec)
      outputEffects?.schedule(safeWhen, offsetTimelineSec)
      scheduleSampleFades(entry, volume.gain, safeWhen, offsetTimelineSec)
      const safeOffset = resolveSourceStartOffset({
        source,
        entry,
        bufferDuration: audioBuffer.duration,
        offsetPlanSec,
        offsetSourceSec
      })
      source.playbackRate.setTargetAtTime(initialTempoRatio, safeWhen, 0.0001)
      const scheduled = source.start(safeWhen, safeOffset)
      source.stop(
        safeWhen +
          (entryHasExactEnd(entry)
            ? Math.max(0, entry.duration - offsetTimelineSec)
            : Math.max(0.02, entry.duration - offsetTimelineSec) + 0.02)
      )
      transportGraphNodes.push(graphNode)
      await scheduled
    }
  }
}
