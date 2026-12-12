import { masterVstTempo } from './mixtapeGlobalTempoState'
import { createMasterInsert } from './studioMasterVst'
import { renderVstInsert, VstInsertError } from './studioVstAudio'
import { StudioDynamics } from '@shared/mixtapeStudioDynamics'
import { studioMaster } from './mixtapeStudioMasterState'
import {
  neutralChannel,
  type TrackChannel,
  type MixtapeStudioMaster
} from '@shared/mixtapeStudioMaster'
import { shallowRef, shallowReactive } from 'vue'
import limiterWorkletUrl from '../../workers/mixtapeStudioLimiter.worklet?worker&url'

const installed = new WeakMap<BaseAudioContext, Promise<void>>()

export const masterReduction = shallowRef({ compressor: 0, limiter: 0 })
export function ensureStudioDynamicsModule(context: BaseAudioContext) {
  let worklet = installed.get(context)
  if (!worklet) {
    worklet = context.audioWorklet.addModule(limiterWorkletUrl).catch((error: unknown) => {
      installed.delete(context)
      throw error
    })
    installed.set(context, worklet)
  }
  return worklet
}

const channels = new Map<string, Set<AudioWorkletNode>>()
export const channelPeaks = shallowReactive(new Map<string, number>())
export function previewStudioChannel(id: string, channel: TrackChannel) {
  for (const node of channels.get(id) ?? []) node.port.postMessage({ ...channel })
}
export function needsStudioChannel(ctx: BaseAudioContext, channel?: TrackChannel) {
  return (
    channel &&
    (ctx instanceof AudioContext || channel.gain || channel.balance || channel.compression)
  )
}
export function createStudioChannel(destination: AudioNode, id: string, channel?: TrackChannel) {
  const ctx = destination.context
  if (!needsStudioChannel(ctx, channel)) return
  const live = ctx instanceof AudioContext
  const controls =
    live && studioMaster.value ? (studioMaster.value.tracks?.[id] ?? neutralChannel) : channel
  const node = new AudioWorkletNode(ctx, 'mixtape-track-channel', {
    processorOptions: { channel: controls, meter: live },
    outputChannelCount: [2]
  })
  node.connect(destination)
  if (live) {
    const group = channels.get(id) ?? new Set<AudioWorkletNode>()
    group.add(node)
    channels.set(id, group)
    node.port.onmessage = ({ data }) => channelPeaks.set(id, data)
  }
  return {
    node,
    disconnect() {
      const group = channels.get(id)
      if (group?.delete(node) && !group.size) {
        channels.delete(id)
        channelPeaks.delete(id)
      }
      node.port.onmessage = null
      node.port.postMessage('close')
      node.port.close()
      node.disconnect()
    }
  }
}

export async function createStudioLimiter(
  context: AudioContext,
  destination: AudioNode,
  settings: MixtapeStudioMaster,
  startSec: number,
  bpm: number,
  fail: () => void
) {
  await ensureStudioDynamicsModule(context)
  const node = new AudioWorkletNode(context, 'mixtape-studio-limiter', {
    processorOptions: { ...settings, tracks: undefined, vst: undefined },
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2]
  })
  node.port.onmessage = ({ data }) => {
    masterReduction.value = data
  }
  const chain = settings.vst?.filter((s) => !s.bypass) ?? []
  let insert: Awaited<ReturnType<typeof createMasterInsert>> | undefined
  try {
    if (chain.length) insert = await createMasterInsert(node, chain, bpm, startSec, fail)
  } catch (e) {
    node.port.postMessage('close')
    node.port.close()
    throw e
  }
  node.connect(destination)
  return {
    node: insert?.node ?? node,
    latency: insert?.latency ?? 0,
    schedule: insert?.schedule,
    dispose() {
      insert?.dispose()
      node.port.onmessage = null
      masterReduction.value = { compressor: 0, limiter: 0 }
      node.disconnect()
      node.port.postMessage('close')
      node.port.close()
    }
  }
}

export async function applyStudioMasterToBuffer(
  audio: AudioBuffer,
  shouldAbort: () => boolean,
  settings: MixtapeStudioMaster,
  offset: number,
  bpm: number
) {
  for (const slot of settings.vst ?? []) {
    if (slot.bypass || !slot.mix) continue
    try {
      audio = await renderVstInsert(audio, slot, bpm, offset, shouldAbort, masterVstTempo(bpm))
    } catch (e) {
      if (shouldAbort()) throw e
      throw new VstInsertError(slot.name, e)
    }
  }
  if (!settings.limiter && !settings.compressor?.enabled) return audio
  const limiter = new StudioDynamics(audio.sampleRate, settings)
  const left = audio.getChannelData(0)
  const right = audio.getChannelData(1)
  const end = audio.length + limiter.latency
  for (let i = 0; i < end; i++) {
    limiter.process(left[i] ?? 0, right[i] ?? 0)
    const index = i - limiter.latency
    if (index >= 0) {
      left[index] = limiter.left
      right[index] = limiter.right
    }
    if ((i & 65535) === 0) {
      if (shouldAbort()) throw new Error('mixtape.outputCancelled')
      if (i) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  return audio
}
