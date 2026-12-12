import type { VstLibraryItem, VstRack } from './studioVstLibrary'
import type { FxPreset } from './studioFxPresets'
import { shallowRef, type InjectionKey } from 'vue'
import type { StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import type { transitionMusicalClock } from './timelineBeatNavigation'

export type EffectGrid = {
  start: number
  end: number
  clock: ReturnType<typeof transitionMusicalClock>
}
type Payload =
  { preset?: FxPreset; effect: StudioTransitionEffect } | { rack: VstRack; plugin: VstLibraryItem }
type Pointer = Payload & {
  x: number
  y: number
  free: boolean
}
export function createStudioFxDrag() {
  const pointer = shallowRef<Pointer>()
  const drop = shallowRef<() => void>()
  function register(target: () => void) {
    drop.value = target
    return () => {
      if (drop.value === target) drop.value = undefined
    }
  }
  return { pointer, register, commit: () => drop.value?.() }
}
export const fxDragKey: InjectionKey<ReturnType<typeof createStudioFxDrag>> = Symbol('studioFxDrag')

// The timeline and lower editor are siblings. Keep pointer capture in the list
// and let the waveform derive the exact same range for the preview and commit.
export function fxDropRange(grid: EffectGrid, ratio: number, free: boolean, bars?: number) {
  const { start, end, clock } = grid
  const duration = end - start
  if (duration <= 0 || ratio < 0 || ratio > 1) return
  const beat = clock.beatAt(start + ratio * duration)
  const last = clock.beatAt(end)
  const first = free ? beat : Math.min(Math.round(beat), Math.ceil(last - 1e-6) - 1)
  const at = Math.max(start, Math.min(end - Math.min(0.05, duration), clock.timeAt(first)))
  const stop = bars ? Math.min(end, clock.timeAt(clock.beatAt(at) + bars * 4)) : end
  if (stop <= at) return
  return { start: (at - start) / duration, end: (stop - start) / duration }
}
export function useFxDragSource(drag: ReturnType<typeof createStudioFxDrag> | undefined) {
  let source: { id: number; x: number; y: number; payload: Payload } | undefined
  let moved = false
  function cancel() {
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', onKey, true)
    source = undefined
    if (drag) drag.pointer.value = undefined
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.stopImmediatePropagation()
    event.preventDefault()
    moved = true
    cancel()
  }
  function down(event: PointerEvent, effect: StudioTransitionEffect, preset?: FxPreset) {
    begin(event, { effect, preset })
  }
  function downVst(event: PointerEvent, rack: VstRack, plugin: VstLibraryItem) {
    begin(event, { rack, plugin })
  }
  function begin(event: PointerEvent, payload: Payload) {
    if (!drag || !event.isPrimary || event.button !== 0) return
    moved = false
    source = { id: event.pointerId, x: event.clientX, y: event.clientY, payload }
    const target = event.currentTarget as HTMLElement
    target.setPointerCapture(event.pointerId)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey, true)
  }
  function move(event: PointerEvent) {
    if (!drag || !source || source.id !== event.pointerId) return
    const x = event.clientX,
      y = event.clientY
    if (!moved && Math.hypot(x - source.x, y - source.y) < 5) return
    moved = true
    drag.pointer.value = {
      ...source.payload,
      x,
      y,
      free: event.ctrlKey || event.metaKey || event.altKey
    }
  }
  function end(event: PointerEvent) {
    if (source?.id !== event.pointerId) return
    if (moved && event.type === 'pointerup') {
      move(event)
      drag?.commit()
    }
    cancel()
  }
  return {
    down,
    downVst,
    move,
    end,
    cancel,
    clicked: (event: MouseEvent) => !moved || event.detail === 0
  }
}
