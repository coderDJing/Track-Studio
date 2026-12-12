import { transportPitchMessage } from './transportPitchMessage'
import { readVstSlots, type VstSlot } from '@shared/mixtapeVst'
import type { TransportEntry } from './timelineTransportAudioData'
import type { TransportPlaybackSourceMode } from './timelineTransportPlaybackNodes'
import {
  createTransportSequencedBufferSource,
  ensureTransportSequencerWorkletModule
} from './timelineTransportPlayableSource'
import { createTransportR3Source } from './timelineTransportR3Source'
import { createTransportPlanBuffer, resolveSequenceFrames } from './timelineTransportR3Plan'
import { prepareSampleVstEntry } from './studioSampleVstAudio'
import { openVstStream } from './studioVstStream'
import { prepareStudioEntry, VstInsertError } from './studioVstAudio'
export { studioGraphError } from './studioVstAudio'

export type LiveRack = {
  trackId: string
  read: (committed: boolean) => VstSlot[]
  fail: () => void
  active: (change: number) => void
}
let current: LiveRack | undefined
export function monitorRack(rack: LiveRack) {
  current = rack
  return () => {
    if (current === rack) current = undefined
  }
}
export const liveInsertFor = new WeakMap<TransportEntry, LiveRack>()
export async function preparePlaybackEntry(entry: TransportEntry, stale: () => boolean) {
  if (
    !current ||
    current.trackId !== entry.trackId ||
    entry.exitRender ||
    entry.echoTap ||
    !entry.studioVst?.some((s) => !s.bypass)
  )
    return prepareStudioEntry(entry, stale)
  const copy = prepareSampleVstEntry({ ...entry, studioVst: readVstSlots(entry.studioVst) })
  liveInsertFor.set(copy, current)
  return copy
}

export function frameToSource(segments: { startFrame: number; endFrame: number }[], frame: number) {
  if (!segments.length) return frame
  let rest = frame
  for (const segment of segments) {
    const size = segment.endFrame - segment.startFrame
    if (rest < size) return segment.startFrame + rest
    rest -= size
  }
  return segments[segments.length - 1].endFrame
}

// The worklet reports its actual input cursor. Feed wet frames ahead of that cursor,
// so tempo changes and seeking never rely on animation frames or a wall clock.
export async function createLiveVstSource(
  ctx: AudioContext,
  buffer: AudioBuffer,
  entry: TransportEntry,
  mode: TransportPlaybackSourceMode,
  rack: LiveRack
) {
  const r3 = mode === 'r3' || mode === 'sequenced-r3'
  const sequence = mode.startsWith('sequenced') ? entry.playbackSequence : undefined
  const segments =
    sequence && sequence.segments.length > 1 ? resolveSequenceFrames(buffer, sequence) : []
  const plan = createTransportPlanBuffer(ctx, buffer, sequence)
  const rate = plan.sampleRate
  const channels = [plan.getChannelData(0), plan.getChannelData(plan.numberOfChannels > 1 ? 1 : 0)]
  if (!r3) await ensureTransportSequencerWorkletModule(ctx)
  const source = r3
    ? await createTransportR3Source(ctx, plan, undefined, entry, true)
    : createTransportSequencedBufferSource(ctx, plan, undefined, true)
  source.startOffsetKind = segments.length ? 'plan' : 'source'
  const port = source.streamPort!
  const slots = entry.studioVst!.filter((s) => !s.bypass)
  const bpm = entry.originalBpm > 0 ? entry.originalBpm : entry.bpm > 0 ? entry.bpm : 120
  const oldPrepare = source.prepareStart,
    oldDisconnect = source.disconnect
  let stream: Awaited<ReturnType<typeof openVstStream>> | undefined
  let input = 0,
    start = 0,
    wanted = 0,
    consumed = 0
  let running = false,
    closed = false
  let chain = slots
  let recent: VstSlot[] | undefined
  function close() {
    if (closed) return
    closed = true
    port.removeEventListener('message', report)
    if (stream) {
      rack.active(-1)
      stream.close()
    }
    oldDisconnect()
  }
  function fail(error: unknown) {
    if (closed) return
    console.error('VST3 live playback interrupted', error)
    close()
    rack.fail()
  }
  async function fill() {
    if (running || closed || !stream) return
    running = true
    try {
      while (!closed && input - stream.latency < wanted) {
        const count = Math.min(1024, Math.ceil((wanted - input + stream.latency) / 256) * 256)
        const data = new Float32Array(count * 2)
        for (let i = 0; i < count && input + i < plan.length; i++) {
          data[2 * i] = channels[0][input + i]
          data[2 * i + 1] = channels[1][input + i]
        }
        const changes = rack.read(current !== rack)
        if (recent !== changes) {
          recent = changes
          const active = changes.filter((s) => !s.bypass)
          if (active.length === slots.length && active.every((s, i) => s.id === slots[i].id))
            chain = entry.sampleVstLanes?.(active) ?? active
        }
        const result = await stream.render(
          data,
          chain,
          (relative) =>
            (entry.windowOrigin ?? 0) +
            frameToSource(segments, Math.max(0, input + relative)) / rate
        )
        if (closed) return
        const origin = input - stream.latency
        input += count
        const from = Math.max(origin, start),
          until = Math.min(origin + count, plan.length)
        if (until <= from) continue
        const left = new Float32Array(until - from),
          right = new Float32Array(until - from)
        for (let i = 0; i < left.length; i++) {
          const j = (from - origin + i) * 2
          left[i] = result[j]
          right[i] = result[j + 1]
        }
        port.postMessage({ type: 'vst', from, left, right }, [left.buffer, right.buffer])
      }
    } finally {
      running = false
    }
  }
  function report(event: MessageEvent<{ type: string; frame: number }>) {
    if (closed || !stream) return
    if (event.data.type === 'vst-starved') return fail(Error('VST3 deadline missed'))
    if (event.data.type !== 'vst-read') return
    const frame = Math.floor(event.data.frame)
    if (frame <= consumed) return
    consumed = frame
    const lead = Math.max(
      r3 ? 3072 : 1536,
      Math.ceil(
        rate *
          ((r3 ? 0.064 : 0.046) + Math.min(0.05, (slots.length - 1) * 0.009)) *
          Math.max(1, source.playbackRate.value)
      )
    )
    wanted = Math.min(plan.length, Math.max(wanted, frame + lead))
    void fill().catch(fail)
  }
  source.disconnect = close
  source.prepareStart = async (offset: number) => {
    stream = await openVstStream(slots, rate, bpm)
    rack.active(1)
    start = consumed = Math.max(0, Math.floor(offset * rate) - 2)
    const seekFrame = start
    const pitch = transportPitchMessage(entry)
    if ('slices' in pitch) {
      // A seek into an accelerated slice needs the original attack and tail.
      for (const sec of pitch.slices) {
        if (sec > offset) break
        start = Math.max(0, Math.floor(sec * rate) - 2)
      }
    }
    input = Math.max(0, start - Math.round(rate * 0.25))
    wanted = Math.min(
      plan.length,
      seekFrame +
        Math.max(
          r3 ? 12288 : 3072,
          Math.ceil(rate * (r3 ? 0.25 : 0.06) * Math.max(1, source.playbackRate.value))
        )
    )
    if ('slices' in pitch) {
      const next = pitch.slices.find((sec) => sec > offset)
      wanted = Math.max(wanted, Math.min(plan.length, Math.ceil((next ?? plan.duration) * rate)))
    }
    try {
      await fill()
      port.addEventListener('message', report)
      await oldPrepare?.(offset)
    } catch (error) {
      close()
      throw new VstInsertError(slots.map((s) => s.name).join(', '), error)
    }
  }
  return source
}
