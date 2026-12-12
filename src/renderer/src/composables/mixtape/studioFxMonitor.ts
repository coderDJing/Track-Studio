import {
  defaultDelaySettings,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'

import { studioFxGrid } from './studioFxGrid'
import type { StudioFxWindow } from './studioTransitionFxPlan'
import type { transitionMusicalClock } from './timelineBeatNavigation'

export type BlockSolo = { trackId: string; blockId?: string; effect: StudioTransitionEffect }
let isolated: BlockSolo | undefined
export function isolateStudioEffect(target: BlockSolo) {
  isolated = target
  return () => {
    if (isolated === target) isolated = undefined
  }
}
const armed = new Map<string, StudioFxWindow>()
export function neutralFxWindow(
  effect: StudioTransitionEffect,
  clock: ReturnType<typeof transitionMusicalClock>,
  origin: number,
  length: number
) {
  const start = clock.timeAt(origin),
    end = clock.timeAt(origin + length)
  const neutral = effect === 'filter' ? 0.5 : 0
  const lanes = {
    [effect]: [
      { sec: start, amount: neutral },
      { sec: end, amount: neutral }
    ]
  }
  const window = {
    start,
    end,
    ...studioFxGrid(clock, start, end, [effect]),
    lanes,
    bounded: true,
    delays: { [effect]: defaultDelaySettings(effect) }
  }
  return window
}
export function armFxMonitor(id: string, window: StudioFxWindow) {
  armed.set(id, window)
  return () => {
    if (armed.get(id) === window) armed.delete(id)
  }
}
export function monitorWindows(id: string, windows: StudioFxWindow[] | undefined, live: boolean) {
  const solo = live && isolated
  if (solo) {
    if (solo.trackId !== id) return []
    return (windows ?? []).filter((w) => w.blockId === solo.blockId && w.lanes[solo.effect])
  }
  const window = live && armed.get(id)
  return window ? [...(windows ?? []), window] : (windows ?? [])
}

type Override = {
  target?: string | null
  effect: StudioTransitionEffect
  value?: number
  q?: number
  feedbackScale?: number
  pitch?: number
  gateWidth?: number
  bands?: number
  period?: number
}
type Monitor = (message: Override) => void
const tracks = new Map<string, Set<Monitor>>()
const overrides = new Map<string, Map<string, Override>>()

// Live overrides stay on the chosen song or sample instance, never offline rendering.
export function attachFxMonitor(
  trackId: string,
  node: AudioWorkletNode,
  windows: StudioFxWindow[] = [],
  deck = false
) {
  if (!(node.context instanceof AudioContext)) return
  const group = tracks.get(trackId) ?? new Set<Monitor>()
  // undefined is the deck knob, null is an unnumbered transition/sample or temporary pad.
  const send: Monitor = (message) => {
    if (
      message.target === undefined
        ? deck
        : windows.some((w) => (w.blockId ?? null) === message.target && w.lanes[message.effect])
    )
      node.port.postMessage(message)
  }
  group.add(send)
  tracks.set(trackId, group)
  for (const override of overrides.get(trackId)?.values() ?? []) send(override)
  return () => {
    group.delete(send)
    if (!group.size) tracks.delete(trackId)
  }
}

export function previewTrackFx(trackId: string, message: Override) {
  const active = overrides.get(trackId) ?? new Map<string, Override>()
  const key = JSON.stringify([
    message.effect,
    message.target === undefined ? false : message.target
  ])
  if (message.value === undefined) active.delete(key)
  else active.set(key, message)
  if (active.size) overrides.set(trackId, active)
  else overrides.delete(trackId)
  for (const send of tracks.get(trackId) ?? []) send(message)
}
