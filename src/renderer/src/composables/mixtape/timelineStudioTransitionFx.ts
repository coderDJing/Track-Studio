import type { TransportEntry } from './timelineTransportAudioData'
import { connectSampleEffects, ensureSampleEffectsModule } from './timelineSampleEffects'

const modules = new WeakMap<BaseAudioContext, Promise<void>>()
const processor = new URL('../../workers/mixtapeStudioTransitionFx.worklet.js', import.meta.url)

export async function ensureTimelineEffectModules(
  context: BaseAudioContext,
  entry: TransportEntry
) {
  if (entry.sampleEffects || entry.studioFx?.some(({ lanes }) => lanes.echo)) {
    await ensureSampleEffectsModule(context)
  }
  if (
    !entry.studioFx?.some(({ lanes }) => lanes.brake || lanes.pump || lanes.filter || lanes.noise)
  )
    return
  let pending = modules.get(context)
  if (!pending) {
    pending = context.audioWorklet.addModule(processor.href).catch((error: unknown) => {
      modules.delete(context)
      throw error
    })
    modules.set(context, pending)
  }
  await pending
}

export function createStudioFxNodes(entry: TransportEntry, context: BaseAudioContext) {
  const windows = entry.studioFx
  if (!windows?.length) return
  function create(stage: 'pre' | 'filter' | 'noise') {
    return new AudioWorkletNode(context, 'mixtape-studio-transition-fx', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { windows, stage }
    })
  }
  const pre = windows.some(({ lanes }) => lanes.brake || lanes.pump) ? create('pre') : undefined
  const filter = windows.some(({ lanes }) => lanes.filter) ? create('filter') : undefined
  const noise = windows.some(({ lanes }) => lanes.noise) ? create('noise') : undefined
  const nodes = [pre, filter, noise].filter((node) => node !== undefined)
  return {
    pre,
    filter,
    noise,
    schedule(when: number, offset: number) {
      for (const node of nodes) {
        node.parameters.get('timelineOrigin')!.value = entry.startSec + offset - when
        const active = node.parameters.get('active')!
        active.setValueAtTime(1, when)
        active.setValueAtTime(0, when + entry.duration - offset)
      }
    },
    disconnect() {
      for (const node of nodes) {
        node.disconnect()
        node.port.postMessage('close')
        node.port.close()
      }
    }
  }
}

export function connectStudioTransitionEcho(
  entry: TransportEntry,
  source: AudioNode,
  destination: AudioNode
) {
  const trackStart = entry.startSec - entry.localStartSec
  const echo = entry.studioFx
    ?.flatMap(({ lanes }) => lanes.echo ?? [])
    .map(({ sec, amount }) => ({ sec: sec - trackStart, amount }))
  if (!echo?.length) return
  return connectSampleEffects({ ...entry, sampleEffects: { echo } }, source, destination)
}

export function studioFxPrerollStart(entry: TransportEntry, start: number) {
  let from = start
  for (const window of entry.studioFx ?? []) {
    if (
      window.start >= start ||
      entry.startSec + entry.duration + (entry.effectTailSec ?? 0) <= start
    )
      continue
    const { echo, brake, noise, filter, pump } = window.lanes
    if (echo || brake || (window.end > start && (noise || filter || pump)))
      from = Math.min(from, window.start)
  }
  return from
}
