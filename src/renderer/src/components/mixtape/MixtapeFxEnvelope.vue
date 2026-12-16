<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  STUDIO_FX_MAX_POINTS,
  STUDIO_FILTER_MIN_Q as lo,
  STUDIO_FILTER_MAX_Q as hi,
  defaultDelaySettings,
  type StudioFxPoint,
  type StudioFxRange
} from '@shared/mixtapeStudioTransitionFx'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import type { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import { defaultFxCurve } from '../../composables/mixtape/studioTransitionFxPlan'
import {
  commitSecondary,
  secondaryPoints,
  type EditorPoint
} from '../../composables/mixtape/studioFxAxis'
import { filterPosition } from '../../composables/mixtape/studioFilterMotion'
import { moveFxPoint, useStudioFxSelection } from '../../composables/mixtape/useStudioFxSelection'
import { traceFxCurve, startFxBend, splitFxBend } from '../../composables/mixtape/studioFxBend'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  controls: StudioTransitionFxControls
  grid: { start: number; end: number; clock: ReturnType<typeof transitionMusicalClock> }
  take?: StudioFxRange
  secondary?: boolean
  disabled: boolean
  scale: number
}>()
const { t } = useI18n()
const effect = computed(() => props.controls.selected)
const bipolar = computed(() => effect.value === 'filter' && !props.secondary)
function label(v: number) {
  if (!props.secondary) return Math.round(v * 100) + '%'
  if (effect.value === 'filter') return 'Q ' + (lo + (hi - lo) * v).toFixed(2)
  if (effect.value === 'trans')
    return t('mixtape.studio.gateWidth') + ' ' + Math.round(v * 100) + '%'
  if (effect.value === 'pitch')
    return (v * 24 - 12).toFixed(2) + ' ' + t('mixtape.studio.pitchAxis')
  const feedback = (range.value.delay ?? defaultDelaySettings(effect.value)).feedback
  return t('mixtape.studio.delayFeedback') + ' ' + Math.round(feedback * v * 100) + '%'
}
const range = computed(
  () => props.take ?? props.controls.ranges[effect.value] ?? { start: 0, end: 1 }
)
const bounds = computed(() => {
  const { start, end, clock } = props.grid
  const left = start + range.value.start * (end - start)
  const right = start + range.value.end * (end - start)
  const origin = clock.beatAt(left)
  return { left, span: right - left, origin, length: clock.beatAt(right) - origin }
})
const shown = computed(
  () =>
    (!!props.take || props.controls.active.includes(effect.value)) &&
    bounds.value.span * props.scale >= (props.take ? 1 : 32) &&
    bounds.value.length > 0
)
const disabled = computed(() => props.disabled || props.controls.busy || !!props.take)
const source = computed(
  () => range.value.curve ?? defaultFxCurve(effect.value, bounds.value.length)
)
const base = computed<EditorPoint[]>(() =>
  props.secondary ? secondaryPoints(effect.value, source.value) : source.value
)
const draft = ref<StudioFxPoint[]>()
const points = computed(() => draft.value ?? base.value)
const root = ref<HTMLElement>()
function positionsFor(curve: StudioFxPoint[], signed = bipolar.value) {
  const { left, span, origin, length } = bounds.value
  return curve.map(({ at, amount }) => ({
    x: (100 * (props.grid.clock.timeAt(origin + at * length) - left)) / span,
    y: signed ? 50 - 50 * amount : 100 - 100 * amount
  }))
}
const positions = computed(() => positionsFor(points.value))
const line = computed(() =>
  positionsFor(props.secondary ? points.value : traceFxCurve(points.value))
    .map((p) => p.x + ',' + p.y)
    .join(' ')
)
const takeReference = computed(() => {
  if (
    !props.take ||
    props.secondary ||
    !source.value.some(
      (p) =>
        p.q !== undefined ||
        p.feedbackScale !== undefined ||
        p.pitch !== undefined ||
        p.gateWidth !== undefined
    )
  )
    return
  return positionsFor(secondaryPoints(effect.value, source.value), false)
    .map((p) => p.x + ',' + p.y)
    .join(' ')
})
const referenceLine = computed(() =>
  positionsFor(traceFxCurve(source.value), effect.value === 'filter')
    .map((p) => p.x + ',' + p.y)
    .join(' ')
)
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const group = useStudioFxSelection(
  points,
  apply,
  () => bounds.value.length,
  () => (bipolar.value ? -1 : 0),
  () => !!props.secondary && effect.value === 'pitch'
)
watch(
  [effect, () => props.secondary, () => bounds.value.left, () => bounds.value.span],
  group.reset
)
function fraction(e: PointerEvent) {
  const rect = root.value!.getBoundingClientRect()
  const { left, span, origin, length } = bounds.value
  return clamp(
    (props.grid.clock.beatAt(left + span * clamp((e.clientX - rect.left) / rect.width)) - origin) /
      length
  )
}
const groupStyle = computed(() => {
  const band = group.band.value
  if (!band) return
  const { left, span, origin, length } = bounds.value
  const x = (at: number) => (100 * (props.grid.clock.timeAt(origin + length * at) - left)) / span
  return { left: x(band[0]) + '%', width: x(band[1]) - x(band[0]) + '%' }
})
let bend: ReturnType<typeof startFxBend>
let drag: { id: number; index: number; x: number; y: number; start: StudioFxPoint[] } | undefined
const draggingIndex = ref<number | null>(null)
const focusedIndex = ref<number | null>(null)
const dragReadout = computed(() => {
  const index = draggingIndex.value ?? focusedIndex.value
  if (index === null || bend) return null
  const pt = points.value[index]
  const pos = positions.value[index]
  if (!pt || !pos) return null
  return {
    leftPct: Math.max(6, Math.min(94, pos.x)),
    topPct: pos.y < 28 ? Math.min(88, pos.y + 18) : Math.max(12, pos.y - 18),
    text: label(pt.amount)
  }
})
function cancel() {
  bend = undefined
  drag = undefined
  draggingIndex.value = null
  draft.value = undefined
}
watch(
  [
    effect,
    () => props.secondary,
    () => props.grid.start,
    () => props.grid.end,
    () => props.controls.ranges[effect.value]?.start,
    disabled
  ],
  cancel
)
function position(e: PointerEvent) {
  const rect = root.value!.getBoundingClientRect()
  const { left, span, origin, length } = bounds.value
  const beat =
    props.grid.clock.beatAt(left + clamp((e.clientX - rect.left) / rect.width) * span) - origin
  const at = clamp((e.altKey || e.metaKey || e.ctrlKey ? beat : Math.round(beat)) / length)
  const y = clamp((rect.bottom - e.clientY) / rect.height)
  return { at, amount: Number((bipolar.value ? 2 * y - 1 : y).toFixed(4)) }
}
function begin(e: PointerEvent, index?: number) {
  if (disabled.value || !root.value || drag || e.button !== 0 || !e.isPrimary) return
  if (group.begin(e, root.value, index, fraction(e))) return
  const list = base.value.map((p) => ({ ...p }))

  if (index === undefined && !props.secondary && e.altKey) {
    bend = startFxBend(list, fraction(e), e.clientY, root.value.clientHeight, bipolar.value ? 2 : 1)
    if (bend) {
      drag = { id: e.pointerId, index: 0, x: e.clientX, y: e.clientY, start: list }
      draft.value = list
      root.value.setPointerCapture(e.pointerId)
      return
    }
  }
  if (index === undefined) {
    const { at } = position(e)
    index = list.findIndex((p) => Math.abs(p.at - at) < 0.00001)
    if (index === -1) {
      if (list.length >= STUDIO_FX_MAX_POINTS) return
      const { amount, q, pitch, gateWidth, feedbackScale } = filterPosition(source.value, at)
      index = list.findIndex((p) => p.at > at)
      if (index <= 0) return
      const point = {
        ...splitFxBend(list, index, at),
        at,
        amount,
        ...(pitch !== undefined && { pitch }),
        ...(gateWidth !== undefined && { gateWidth }),
        ...(feedbackScale !== undefined && { feedbackScale }),
        ...(effect.value === 'filter' && { q })
      }
      list.splice(index, 0, props.secondary ? secondaryPoints(effect.value, [point])[0] : point)
    }
  }
  const target = e.currentTarget as HTMLElement
  if (target instanceof HTMLButtonElement) target.focus({ preventScroll: true })
  drag = { id: e.pointerId, index, x: e.clientX, y: e.clientY, start: list }
  draggingIndex.value = index
  draft.value = list
  root.value.setPointerCapture(e.pointerId)
}
function move(e: PointerEvent) {
  if (root.value && group.move(e, fraction(e))) return
  if (!root.value || !drag || !draft.value || drag.id !== e.pointerId) return
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 2) return
  if (bend) {
    draft.value = bend(e.clientY)
    return
  }
  const { at, amount } = position(e)
  const { start, index, x } = drag
  draft.value = moveFxPoint(
    start,
    index,
    Math.abs(e.clientX - x) < 2 ? start[index].at : at,
    amount
  ).curve
}
function apply(curve: StudioFxPoint[]) {
  if (disabled.value || JSON.stringify(curve) === JSON.stringify(base.value)) return
  props.controls.setRange(effect.value, {
    ...range.value,
    curve: props.secondary ? commitSecondary(effect.value, curve, source.value) : curve
  })
}
function end(e: PointerEvent) {
  if (group.finish(e) || drag?.id !== e.pointerId || !draft.value) return
  if (e.type === 'pointerup') {
    move(e)
    apply(draft.value.map((p) => ({ ...p })))
  }
  cancel()
}
function neutralAmount() {
  if (!props.secondary) return 0
  if (effect.value === 'pitch' || effect.value === 'trans') return 0.5
  return 0
}
function resetPoint(index: number) {
  const target = neutralAmount()
  if (Math.abs((base.value[index]?.amount ?? target) - target) < 0.0001) return
  const list = base.value.map((p) => ({ ...p }))
  list[index].amount = target
  apply(list)
}
function remove(index: number) {
  if (index > 0 && index < base.value.length - 1) apply(base.value.filter((_, i) => i !== index))
  else resetPoint(index)
}
function nudgePointWheel(index: number, e: WheelEvent) {
  if (disabled.value || drag) return
  const list = base.value.map((p) => ({ ...p }))
  const point = list[index]
  if (!point) return
  const step = e.shiftKey ? 0.01 : 0.05
  const minVal = bipolar.value ? -1 : 0
  const next = Math.max(
    minVal,
    Math.min(1, Number((point.amount + (e.deltaY < 0 ? step : -step)).toFixed(4)))
  )
  if (next === point.amount) return
  point.amount = next
  apply(list)
}
function key(e: KeyboardEvent, i: number) {
  if (e.key === 'Escape') return cancel()
  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    points.value.length > 0 &&
    (e.key === 'Home' || e.key === 'End')
  ) {
    const targetIdx = e.key === 'Home' ? 0 : points.value.length - 1
    const btn = root.value?.querySelector<HTMLButtonElement>(`[data-line-point="${targetIdx}"]`)
    if (btn) {
      e.preventDefault()
      btn.focus({ preventScroll: true })
    }
    return
  }
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']')
  ) {
    const nextIdx = i + (e.code === 'BracketRight' || e.key === ']' ? 1 : -1)
    const btn = root.value?.querySelector<HTMLButtonElement>(`[data-line-point="${nextIdx}"]`)
    if (btn) {
      e.preventDefault()
      btn.focus({ preventScroll: true })
    }
    return
  }
  if (disabled.value || group.key(e)) return
  if (
    e.key === 'Home' ||
    (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === '0' || e.code === 'KeyR'))
  ) {
    e.preventDefault()
    resetPoint(i)
    return
  }
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    (e.code === 'KeyM' || e.key === 'End')
  ) {
    e.preventDefault()
    const target = e.key === 'End' ? 1 : bipolar.value ? -1 : 0
    if (Math.abs((base.value[i]?.amount ?? target) - target) < 0.0001) return
    const list = base.value.map((p) => ({ ...p }))
    list[i].amount = target
    apply(list)
    return
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    if (!e.repeat) remove(i)
    return
  }
  const isPage = e.key === 'PageUp' || e.key === 'PageDown'
  if (!e.key.startsWith('Arrow') && !isPage) return
  e.preventDefault()
  const list = base.value.map((p) => ({ ...p })),
    p = list[i]
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || isPage) {
    const dir = e.key === 'ArrowUp' || e.key === 'PageUp' ? 1 : -1
    const stepAmt = isPage ? 0.2 : group.step(e)
    p.amount = Math.max(
      bipolar.value ? -1 : 0,
      Math.min(1, Number((p.amount + dir * stepAmt).toFixed(4)))
    )
  } else if (i > 0 && i < list.length - 1) {
    const at = p.at + (e.key === 'ArrowLeft' ? -1 : 1) / bounds.value.length
    if (at <= list[i - 1].at || at >= list[i + 1].at) return
    p.at = at
  }
  apply(list)
}
</script>
<template>
  <div
    v-if="shown"
    ref="root"
    class="fx-lane-line"
    tabindex="-1"
    :data-fx-axis="secondary ? effect : undefined"
    :class="{ locked: disabled, recording: take }"
    :style="{ left: range.start * 100 + '%', width: (range.end - range.start) * 100 + '%' }"
    @keydown.self.stop="!disabled && group.key($event)"
    @blur="group.reset"
    @mousedown.stop
    @click.stop
    @pointermove.stop="move"
    @pointerup.stop="end"
    @pointercancel="end"
    @lostpointercapture="end"
    @contextmenu.stop.prevent
  >
    <i v-if="groupStyle" class="fx-selection" :style="groupStyle"></i>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline v-if="secondary" :points="referenceLine" class="reference" />
      <polyline
        v-else-if="takeReference"
        :points="takeReference"
        class="reference"
        data-take-secondary
      />
      <polyline class="hit" :points="line" @pointerdown.prevent.stop="begin($event)" />
      <polyline :points="line" class="line" />
    </svg>
    <BubbleBoxTrigger
      v-for="(pos, i) in take ? [] : positions"
      :key="i"
      tag="button"
      type="button"
      :aria-disabled="disabled"
      :tabindex="disabled ? -1 : 0"
      :data-line-point="i"
      :class="{ marked: group.includes(i), 'is-dragging': draggingIndex === i }"
      :title="
        draggingIndex === i ? '' : label(points[i].amount) + ' · ' + t('mixtape.studio.fxShapeHint')
      "
      :aria-label="t('mixtape.studio.transitionEffects.' + effect) + ' ' + label(points[i].amount)"
      :style="{ left: pos.x + '%', top: pos.y + '%' }"
      @focus="focusedIndex = i"
      @blur="focusedIndex === i && (focusedIndex = null)"
      @pointerdown.prevent.stop="begin($event, i)"
      @wheel.prevent.stop="nudgePointWheel(i, $event)"
      @keydown.stop="key($event, i)"
      @dblclick.stop.prevent="remove(i)"
      @contextmenu.stop.prevent="remove(i)"
    />
    <output
      v-if="dragReadout"
      class="fx-drag-readout"
      :style="{ left: dragReadout.leftPct + '%', top: dragReadout.topPct + '%' }"
      >{{ dragReadout.text }}</output
    >
  </div>
</template>
<style scoped>
.fx-lane-line {
  position: absolute;
  inset-block: 0;
  pointer-events: none;
  color: var(--studio-amber);
  background: color-mix(in srgb, var(--waveform-bg) 40%, transparent);
  border-inline: 1px solid currentColor;
  box-sizing: border-box;
}
svg {
  width: 100%;
  height: 100%;
  overflow: visible;
}
polyline {
  fill: none;
  vector-effect: non-scaling-stroke;
}
.line {
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-dasharray: 4 2;
  pointer-events: none;
}
.reference {
  stroke: var(--text-secondary);
  stroke-dasharray: 2 3;
  stroke-width: 1;
  pointer-events: none;
}
.fx-lane-line[data-fx-axis] {
  color: var(--studio-sample);
}
.hit {
  pointer-events: stroke;
  stroke: transparent;
  stroke-width: 11;
  cursor: crosshair;
}
button {
  position: absolute;
  transform: translate(-50%, -50%);
  background: currentColor;
  color: inherit;
  border: 1px solid var(--waveform-bg);
  border-radius: 50%;
  height: 8px;
  width: 8px;
  padding: 0;
  pointer-events: auto;
  cursor: grab;
}
.fx-selection {
  position: absolute;
  inset-block: 0;
  pointer-events: none;
  background: color-mix(in srgb, var(--studio-transition) 22%, transparent);
  border-inline: 1px solid var(--studio-transition);
}
button.marked {
  background: var(--studio-transition);
  outline: 1px solid var(--text);
}
button:hover,
button:focus-visible,
button.is-dragging {
  outline: 1px solid var(--text);
  z-index: 2;
}
button.is-dragging {
  width: 10px;
  height: 10px;
  box-shadow: 0 0 0 2px color-mix(in srgb, currentColor 28%, transparent);
}
.fx-drag-readout {
  position: absolute;
  transform: translate(-50%, -50%);
  z-index: 4;
  pointer-events: none;
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 2px 6px var(--mixtape-menu-shadow);
}
.locked .hit,
.locked button {
  pointer-events: none;
}
.recording .reference {
  stroke: var(--studio-amber);
  stroke-width: 1.5;
  stroke-dasharray: 3 2;
}
.recording {
  color: var(--studio-sample);
  background: color-mix(in srgb, var(--studio-sample) 15%, transparent);
}
.recording .line {
  stroke-dasharray: none;
}
</style>
