import { studioFxGroups, type StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import { STUDIO_DELAY_TAIL, type StudioFxWindow } from './studioTransitionFxPlan'

// Each worklet has one processor per effect. Reuse it across disjoint clips,
// but give a second, concurrent instance its own history, automation and routing.
export function studioFxLayers(windows: StudioFxWindow[]) {
  const layers: StudioFxWindow[][] = []
  const ends: Map<StudioTransitionEffect, number>[] = []
  for (const win of windows) {
    const effects = (Object.keys(win.lanes) as (StudioTransitionEffect | 'resonance')[]).filter(
      (name) => name !== 'resonance'
    )
    let i = ends.findIndex((layer) =>
      effects.every((name) => (layer.get(name) ?? -Infinity) <= win.start)
    )
    if (i < 0) {
      i = layers.length
      ends.push(new Map())
      layers.push([])
    }
    layers[i].push(win)
    for (const name of effects) {
      const hold = !win.bounded && (name === 'brake' || name === 'filter')
      const tail = studioFxGroups.time.some((key) => key === name) ? STUDIO_DELAY_TAIL : 0
      ends[i].set(name, hold ? Infinity : win.end + tail)
    }
  }
  return layers
}

export function chainStudioNodes(stages: AudioWorkletNode[], output: AudioNode) {
  return stages.reduceRight<AudioNode>((next, node) => {
    node.connect(next)
    return node
  }, output)
}
