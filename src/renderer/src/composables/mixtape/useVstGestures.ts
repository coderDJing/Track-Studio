import { computed, ref, type Ref } from 'vue'
import { thinVstMotion, vstStep, vstTouch, vstWrite } from './studioVstCurve'
import {
  VST_MIX_ID,
  type VstLane,
  type VstPoint,
  type VstEditorUpdate,
  type VstParam
} from '@shared/mixtapeVst'
import type { useStudioVst } from './useStudioVst'

export function mergeVstLanes(lanes: VstLane[], draft: Map<number, VstPoint[]>): VstLane[] {
  return [
    ...lanes.filter((p) => !draft.has(p.id)),
    ...Array.from(draft, ([id, points]) => ({ id, points }))
  ]
}

// A native XY pad can open more than one VST gesture. Keep their touch intervals
// independent and commit all automation in a single undoable operation on stop.
type GestureSource = Pick<
  ReturnType<typeof useStudioVst>,
  'slot' | 'param' | 'cursor' | 'traces' | 'change'
> & {
  parameters: Readonly<Ref<VstParam[]>>
  timeline: Readonly<Ref<{ snap: { sourceDurationSec: number } } | undefined>>
}
export function useVstGestures(v: GestureSource, armed: Ref<boolean>) {
  const down = ref(new Map<number, number>())
  const traces = v.traces
  const strokes = new Map<number, { base: VstPoint[]; motion: VstPoint[]; heldUntil?: number }>()
  const held = computed(() => (v.param.value ? down.value.get(v.param.value.id) : undefined))
  let first: number | undefined,
    lastTime = 0

  function capture() {
    if (!armed.value) return
    const t = Number(v.cursor.value.toFixed(5))
    for (const [id, value] of down.value) {
      let stroke = strokes.get(id)
      if (!stroke) {
        const param = v.parameters.value.find((p) => p.id === id)
        if (!param?.automate) continue
        const base = traces.value.get(id) ??
          v.slot.value?.lanes.find((l) => l.id === id)?.points ?? [[0, param.value]]
        stroke = { base, motion: [] }
        strokes.set(id, stroke)
      }
      const { base, motion } = stroke
      const last = motion.at(-1)
      if (last && t < last[0]) continue
      const previous = motion.at(-2)
      if (last && t - last[0] < 0.01) {
        // A playhead tick and a new pointer value can share a timestamp.
        // Keep the last distinct sample of a hold before replacing its tail.
        if (
          value !== last[1] &&
          previous?.[1] === last[1] &&
          stroke.heldUntil !== undefined &&
          stroke.heldUntil > previous[0] &&
          stroke.heldUntil < last[0]
        ) {
          last[0] = stroke.heldUntil
          motion.push([t, value])
          stroke.heldUntil = undefined
        } else last[1] = value
      } else if (last && last[1] === value && previous?.[1] === value) {
        stroke.heldUntil = last[0]
        last[0] = t
      } else {
        motion.push([t, value])
        stroke.heldUntil = undefined
      }
      thinVstMotion(motion)
      first ??= t
      lastTime = t
      traces.value.set(id, vstTouch(base, motion, v.timeline.value?.snap.sourceDurationSec ?? 0))
    }
  }
  function input(value: number, id = v.param.value?.id) {
    if (id === undefined || !Number.isFinite(value)) return
    const param = v.parameters.value.find((p) => p.id === id)
    if (!param || (armed.value && !param.automate)) return
    down.value.set(id, vstStep(value, param.steps))
    capture()
  }
  function lift(ids: number[], update?: VstEditorUpdate) {
    const state = update?.state
    if (armed.value) capture()
    const changed = new Map<number, VstPoint[]>()
    let mix: number | undefined
    for (const id of ids) {
      const value = down.value.get(id)
      if (!armed.value && value !== undefined) {
        const base = v.slot.value?.lanes.find((l) => l.id === id)?.points
        if (id === VST_MIX_ID && !base) mix = value
        else
          changed.set(
            id,
            base && base.length > 1 ? vstWrite(base, v.cursor.value, value) : [[0, value]]
          )
      }
      down.value.delete(id)
      strokes.delete(id)
    }
    if ((changed.size || state || mix !== undefined) && v.slot.value)
      return v.change(
        {
          ...(mix !== undefined ? { mix } : {}),
          lanes: mergeVstLanes(v.slot.value.lanes, changed),
          ...(state ? { state } : {})
        },
        update?.parameters
      )
  }
  function release() {
    if (v.param.value) void lift([v.param.value.id])
  }
  function finish(commit: boolean, update?: VstEditorUpdate) {
    const range = first !== undefined && commit ? ([first, lastTime] as const) : undefined
    if (commit && (traces.value.size || update?.state) && v.slot.value)
      void v.change(
        {
          lanes: mergeVstLanes(v.slot.value.lanes, traces.value),
          ...(update?.state ? { state: update.state } : {})
        },
        update?.parameters
      )
    down.value.clear()
    traces.value.clear()
    strokes.clear()
    first = undefined
    return range
  }
  return { down, held, capture, input, lift, release, finish }
}
