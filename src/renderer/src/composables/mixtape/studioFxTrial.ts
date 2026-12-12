import { computed, ref } from 'vue'
import {
  defaultFxPeriod,
  type StudioFxPoint,
  type StudioFxRange,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import { previewTrackFx } from './studioFxMonitor'
import { punchFilterMotion, type filterPosition } from './studioFilterMotion'
import type { StudioTransitionFxControls } from './useStudioTransitionFx'

export type TrialSettings = Pick<StudioFxRange, 'bands' | 'period' | 'mix'>
type Position = ReturnType<typeof filterPosition>

// A live gesture is transient. Retain its coordinates for comparison and explicit placement,
// with a separate target for a new block and for the selected block's playback graph.
export function useStudioFxTrial(
  trackId: string,
  effect: StudioTransitionEffect,
  range: () => StudioFxRange
) {
  const held = ref(false)
  const sample = ref<Position>()
  const changes = ref<TrialSettings>()
  const settings = computed(() => ({ ...range(), ...changes.value }))
  let target: string | null | undefined
  function silence() {
    if (target !== undefined) previewTrackFx(trackId, { effect, target })
    target = undefined
  }
  function listen(id: string | null, p: Position, recording: boolean) {
    if (target !== id) silence()
    target = id
    if (!recording) sample.value = p
    const { mix = 1, bands = 7, period = defaultFxPeriod(effect) } = settings.value
    const amount = p.amount * mix
    previewTrackFx(trackId, {
      effect,
      target: id,
      value: effect === 'filter' ? 0.5 + 0.5 * amount : amount,
      q: effect === 'filter' ? p.q : undefined,
      feedbackScale: p.feedbackScale,
      pitch: p.pitch,
      gateWidth: p.gateWidth,
      bands,
      period
    })
  }
  function reset() {
    silence()
    sample.value = undefined
    changes.value = undefined
    held.value = false
  }
  return { held, sample, settings, changes, listen, silence, reset }
}

export function placePadPoint(
  fx: StudioTransitionFxControls,
  effect: StudioTransitionEffect,
  range: StudioFxRange,
  path: StudioFxPoint[],
  point: StudioFxPoint,
  current: number
) {
  if (fx.busy) return
  const active = fx.active.includes(effect)
  const inside = active && current >= 0 && current <= 1
  if (inside) {
    fx.apply(effect, { ...range, curve: punchFilterMotion(path, [{ ...point, at: current }]) })
    return
  }
  const curve = [
    { ...point, at: 0 },
    { ...point, at: 1 }
  ]
  // A song can have multiple blocks of the same effect. Never flatten the selected
  // block's automation just because the playhead has moved past its end.
  if (fx.insertBlock && fx.newRange) {
    fx.insertBlock(effect, { ...range, ...fx.newRange(), curve })
  } else if (!active) {
    fx.apply(effect, { ...range, curve })
  } else {
    // Sample and transition lanes have one range per effect. Edit the nearest edge.
    fx.apply(effect, {
      ...range,
      curve: punchFilterMotion(path, [{ ...point, at: current < 0 ? 0 : 1 }])
    })
  }
}
