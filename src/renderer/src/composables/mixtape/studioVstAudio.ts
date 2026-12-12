import {
  VST_CHUNK,
  gateVstInput,
  vstWetCurve,
  activeVstSlot,
  nativeVstLanes,
  readVstSlots,
  type VstCommand,
  type VstSlot,
  type VstTempo
} from '@shared/mixtapeVst'
import type { TransportEntry } from './timelineTransportAudioData'
import { prepareSampleVstEntry } from './studioSampleVstAudio'
import { materializeExit } from './timelineExitRender'

export function vstCall<T>(request: VstCommand): Promise<T> {
  return window.electron.ipcRenderer.invoke('mixtape:vst', request)
}

export class VstInsertError extends Error {
  constructor(
    readonly plugin: string,
    cause: unknown
  ) {
    super('VST3 processing failed', { cause })
  }
}
export function studioGraphError(error: unknown, t: (key: string) => string) {
  if (error instanceof VstInsertError)
    return error.plugin + ' · ' + t('mixtape.studio.vstRenderError')
  return t('mixtape.transportPlaybackInitializeFailed')
}

type Stale = () => boolean
let cache = new WeakMap<AudioBuffer, { key: string; buffer: AudioBuffer }>()
export function clearVstCache() {
  cache = new WeakMap()
}

// Process source audio before the existing tempo/loop graph. Do not write wet data back
// to shared decoder references, since two arrangement slots may share the same song.
export async function renderVstInsert(
  source: AudioBuffer,
  slot: VstSlot,
  bpm: number,
  offset: number,
  stale?: Stale,
  tempo?: VstTempo
) {
  const wetAt = vstWetCurve(slot)
  const rate = source.sampleRate
  const length = source.length
  const left = source.getChannelData(0)
  const right = source.numberOfChannels > 1 ? source.getChannelData(1) : left
  const dest = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: rate })
  const l = dest.getChannelData(0),
    r = dest.getChannelData(1)
  const { session, latency } = await vstCall<{ session: string; latency: number }>({
    action: 'start',
    uid: slot.uid,
    state: slot.state,
    rate,
    bpm,
    lanes: nativeVstLanes(slot),
    tempo,
    offset
  })
  try {
    for (let pos = 0; pos < length + latency; pos += VST_CHUNK) {
      if (stale?.()) throw Error('mixtape.outputCancelled')
      const frames = Math.min(VST_CHUNK, Math.ceil((length + latency - pos) / 256) * 256)
      const samples = new Float32Array(frames * 2)
      for (let i = 0; i < frames && pos + i < length; i++) {
        samples[i * 2] = left[pos + i]
        samples[i * 2 + 1] = right[pos + i]
      }
      if (slot.range) gateVstInput(samples, slot.range, (i) => offset + (pos + i) / rate)
      const result = await vstCall<Float32Array>({ action: 'chunk', session, samples })
      if (!(result instanceof Float32Array) || result.length !== samples.length)
        throw Error('VST3 output length mismatch')
      for (let i = 0; i < frames; i++) {
        const j = pos + i - latency
        if (j < 0 || j >= length) continue
        const amount = wetAt?.(offset + j / rate) ?? slot.mix
        l[j] = amount ? left[j] + amount * (result[2 * i] - left[j]) : left[j]
        r[j] = amount ? right[j] + amount * (result[2 * i + 1] - right[j]) : right[j]
      }
    }
    return dest
  } finally {
    await vstCall({ action: 'close', session }).catch((error: unknown) =>
      console.error('VST3 session cleanup failed', error)
    )
  }
}

export async function prepareStudioEntry(entry: TransportEntry, stale?: Stale) {
  if (!entry.studioVst?.some(activeVstSlot)) return materializeExit(entry)
  entry = prepareSampleVstEntry(entry)
  const chain = readVstSlots(entry.studioVst).filter(activeVstSlot)
  const offset = entry.windowOrigin ?? 0
  const bpm = entry.originalBpm > 0 ? entry.originalBpm : entry.bpm > 0 ? entry.bpm : 120
  const key = JSON.stringify([offset, bpm, chain])
  async function process<T extends { audioBuffer: AudioBuffer | null }>(ref: T): Promise<T> {
    const source = ref.audioBuffer
    if (!source) return ref
    const prev = cache.get(source)
    if (prev?.key === key) return { ...ref, audioBuffer: prev.buffer }
    let buffer = source
    for (const slot of chain) {
      try {
        buffer = await renderVstInsert(buffer, slot, bpm, offset, stale)
      } catch (error) {
        if (stale?.()) throw error
        throw new VstInsertError(slot.name, error)
      }
    }
    cache.set(source, { key, buffer })
    return { ...ref, audioBuffer: buffer }
  }
  const out = { ...entry }
  if (entry.audioRef) out.audioRef = await process(entry.audioRef)
  if (entry.stemAudioById) {
    out.stemAudioById = { ...entry.stemAudioById }
    for (const stem of Object.values(entry.stemAudioById)) {
      if (stem) out.stemAudioById[stem.stemId] = await process(stem)
    }
  }
  return materializeExit(out)
}
