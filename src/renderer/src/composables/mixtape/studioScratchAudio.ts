import { scratchMoves, type ScratchSettings } from '@shared/mixtapeScratch'
import type { StudioFxWindow } from './studioTransitionFxPlan'
import type { TransportEntry } from './timelineTransportAudioData'
import { resolveTransportEntryTimeMap } from './timelineTransportPlaybackRate'

type ScratchSource = Pick<
  AudioBuffer,
  'length' | 'duration' | 'getChannelData' | 'sampleRate' | 'numberOfChannels'
>
const processor = new URL('../../workers/mixtapeScratch.worklet.js', import.meta.url)
const modules = new WeakMap<BaseAudioContext, Promise<void>>()
export function ensureScratchModule(ctx: BaseAudioContext) {
  let loading = modules.get(ctx)
  if (!loading) {
    loading = ctx.audioWorklet.addModule(processor.href).catch((error: unknown) => {
      modules.delete(ctx)
      throw error
    })
    modules.set(ctx, loading)
  }
  return loading
}

// Keep a short source slice per gesture, never a copy of the complete track.
// The scratch head can read forward or backward even on a seek into a block.
export function scratchSlice(
  buffer: ScratchSource,
  settings: ScratchSettings,
  anchor: number,
  beat: number,
  left: number,
  right: number
) {
  const { moves, length } = scratchMoves(settings.pattern)
  const lo = Math.min(0, ...moves.map((m) => m.to)),
    hi = Math.max(0, ...moves.map((m) => m.to))
  const rate = buffer.sampleRate
  const a = Math.max(0, Math.round(left * rate)),
    b = Math.min(buffer.length, Math.round(right * rate))
  const frames = Math.min(beat * rate, (b - a - 1) / Math.max(0.0625, hi - lo))
  if (!(frames > 0)) return
  const start = Math.max(
    a,
    Math.min(Math.round(anchor * rate + lo * frames), b - Math.ceil((hi - lo) * frames) - 1)
  )
  const end = Math.min(b, start + Math.ceil((hi - lo) * frames) + 2)
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, index) =>
    buffer.getChannelData(index).slice(start, end)
  )
  return { channels, frames, base: -lo * frames, moves, length, easing: settings.easing }
}
export function scratchProgram(
  entry: TransportEntry,
  buffer: ScratchSource,
  window: StudioFxWindow
) {
  const { start, end, scratch, beats } = window
  if (
    !scratch ||
    end <= entry.startSec ||
    start >= entry.startSec + entry.duration ||
    beats.length < 2
  )
    return
  const map = resolveTransportEntryTimeMap(entry)
  const src = (sec: number) =>
    map.mapLocalToSource(entry.localStartSec + sec - entry.startSec) - (entry.windowOrigin ?? 0)
  const cue = src(scratch.incoming ? end : start)
  const beat = 60 / (entry.tempoSnapshot.gridSourceBpm || entry.originalBpm || entry.bpm || 120)
  const left = entry.sampleClip ? src(entry.startSec) : 0
  const right = entry.sampleClip ? src(entry.startSec + entry.duration) : buffer.duration
  const slice = scratchSlice(buffer, scratch, cue, beat, left, right)
  if (!slice) return
  return { ...slice, start, end, beats, levels: window.lanes.scratch }
}
export function scratchRouting(
  entry: TransportEntry,
  ctx: BaseAudioContext,
  windows: StudioFxWindow[]
) {
  const nodes: AudioWorkletNode[] = []
  let scheduled: [number, number] | undefined
  function activate(node: AudioWorkletNode, when: number, offset: number) {
    node.parameters.get('timelineOrigin')!.value = entry.startSec + offset - when
    const active = node.parameters.get('active')!
    active.setValueAtTime(1, when)
    active.setValueAtTime(0, when + Math.max(0, entry.duration - offset))
  }
  return {
    input(target: AudioNode, buffer: AudioBuffer) {
      const programs = windows.flatMap((w) => scratchProgram(entry, buffer, w) ?? [])
      if (!programs.length) return target
      const node = new AudioWorkletNode(ctx, 'mixtape-scratch', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { programs }
      })
      node.connect(target)
      nodes.push(node)
      if (scheduled) activate(node, ...scheduled)
      return node
    },
    schedule(when: number, offset: number) {
      scheduled = [when, offset]
      for (const node of nodes) activate(node, when, offset)
    },
    disconnect() {
      for (const node of nodes) {
        node.disconnect()
        node.port.postMessage('close')
        node.port.close()
      }
      nodes.length = 0
    }
  }
}
