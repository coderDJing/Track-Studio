import type { TransportEntry } from './timelineTransportAudioData'
import type { StudioFxWindow } from './studioTransitionFxPlan'
import {
  connectStudioTransitionEcho,
  createStudioFxNodes,
  ensureTimelineEffectModules
} from './timelineStudioTransitionFx'

type Listen = (window?: StudioFxWindow) => void
const selected = new Map<string, StudioFxWindow>()
const listeners = new Map<string, Set<Listen>>()

// The pad and the scheduled playback nodes may appear in either order.
export function auditionFxWindow(id: string, window: StudioFxWindow) {
  selected.set(id, window)
  for (const listen of listeners.get(id) ?? []) listen(window)
  return () => {
    if (selected.get(id) !== window) return
    selected.delete(id)
    for (const listen of listeners.get(id) ?? []) listen()
  }
}

// Keep one dry connection on live tracks. Load only the effect under the pointer,
// without restarting the transport or involving the offline render graph.
export function connectFxAudition(entry: TransportEntry, destination: AudioNode) {
  const ctx = destination.context
  if ((!entry.channelControls && !entry.sampleClip) || !(ctx instanceof AudioContext)) return
  const id = entry.trackId
  const input = ctx.createGain()
  input.connect(destination)
  const group = listeners.get(id) ?? new Set<Listen>()
  listeners.set(id, group)
  let generation = 0
  let release: (() => void) | undefined
  let scheduled: ((when: number, offset: number) => void) | undefined
  let time: [number, number] | undefined
  const listen: Listen = (window) => {
    const token = ++generation
    scheduled = undefined
    release?.()
    release = undefined
    if (!window) return
    void ensureTimelineEffectModules(ctx, entry, window)
      .then(() => {
        if (token !== generation || ctx.state === 'closed') return
        const nodes = createStudioFxNodes(entry, ctx, window)
        const sends = connectStudioTransitionEcho(entry, input, destination, window)
        const stage = nodes?.insert[0] ?? nodes?.filter[0] ?? nodes?.pre[0] ?? nodes?.noise[0]
        if (stage) {
          input.disconnect(destination)
          input.connect(stage).connect(destination)
        }
        for (const delay of nodes?.delay ?? []) input.connect(delay).connect(destination)
        release = () => {
          input.disconnect()
          nodes?.disconnect()
          sends?.disconnect()
          input.connect(destination)
        }
        scheduled = (when, offset) => {
          nodes?.schedule(when, offset)
          sends?.schedule(when, offset)
        }
        if (time) scheduled(...time)
      })
      .catch((error: unknown) => {
        if (generation === token) console.error('Could not preview studio effect', error)
      })
  }
  group.add(listen)
  listen(selected.get(id))
  return {
    input,
    schedule(when: number, offset: number) {
      time = [when, offset]
      scheduled?.(when, offset)
    },
    disconnect() {
      group.delete(listen)
      if (!group.size) listeners.delete(id)
      listen()
      input.disconnect()
    }
  }
}
