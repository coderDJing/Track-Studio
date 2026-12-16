<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { vstTrajectory } from '../../composables/mixtape/studioVstCurve'
import { vstValue, type VstPoint, type VstParam } from '@shared/mixtapeVst'
import type { useStudioVst } from '../../composables/mixtape/useStudioVst'
import type { useVstGestures } from '../../composables/mixtape/useVstGestures'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const {
  model: v,
  params,
  gestures,
  recording,
  pending
} = defineProps<{
  model: ReturnType<typeof useStudioVst>
  params: VstParam[]
  gestures: ReturnType<typeof useVstGestures>
  recording: boolean
  pending: boolean
}>()
const emit = defineEmits<{ select: [id: number] }>()
const { t } = useI18n()
const key = 'mixtape.studio.vstAxes.v1.' + v.slot.value?.uid
const axes = ['X', 'Y'] as const
function initial(): [number, number] {
  const saved = localStorage.getItem(key)?.split(',').map(Number)
  const valid = (id: number) => params.some((p) => p.id === id)
  if (saved?.length === 2 && saved[0] !== saved[1] && saved.every(valid))
    return [saved[0], saved[1]]
  const x = params.find((p) => p.id === v.param.value?.id) ?? params[0]
  return [x.id, params.find((p) => p.id !== x.id)!.id]
}
const ids = ref(initial())
const selected = computed(() => ids.value.map((id) => params.find((p) => p.id === id)!))
const pointer = ref<number>()
const padHovered = ref(false)
const padFocused = ref(false)
const disabled = computed(() => pending || v.locked.value)
const curves = computed(() =>
  selected.value.map(
    (p): VstPoint[] =>
      v.traces.value.get(p.id) ??
      v.slot.value?.lanes.find((l) => l.id === p.id)?.points ?? [[0, p.value]]
  )
)
const path = computed(() => vstTrajectory(curves.value[0], curves.value[1], v.view.value))
const values = computed(() =>
  selected.value.map(
    (p, i) => gestures.down.value.get(p.id) ?? vstValue(curves.value[i], v.cursor.value)
  )
)
function focus(index: number) {
  emit('select', ids.value[index])
}
focus(0)
function assign(index: number, event: Event) {
  const id = Number((event.target as HTMLSelectElement).value)
  if (id === ids.value[1 - index]) ids.value.reverse()
  else ids.value[index] = id
  focus(index)
  localStorage.setItem(key, ids.value.join(','))
}
function swapAxes() {
  if (recording || disabled.value || pointer.value !== undefined) return
  ids.value = [ids.value[1], ids.value[0]]
  focus(0)
  localStorage.setItem(key, ids.value.join(','))
}
function onAxisSelectWheel(index: number, event: WheelEvent) {
  if (recording || disabled.value || pointer.value !== undefined) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const choices = params.filter((p) => p.id !== ids.value[1 - index])
  if (choices.length < 2) return
  const curIdx = choices.findIndex((p) => p.id === ids.value[index])
  const next =
    choices[
      Math.max(0, Math.min(choices.length - 1, (curIdx < 0 ? 0 : curIdx) + (delta > 0 ? 1 : -1)))
    ]
  if (!next || next.id === ids.value[index]) return
  ids.value[index] = next.id
  focus(index)
  localStorage.setItem(key, ids.value.join(','))
}
function move(e: PointerEvent) {
  if (e.pointerId !== pointer.value || disabled.value) return
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  gestures.input((e.clientX - r.left) / r.width, ids.value[0])
  gestures.input((r.bottom - e.clientY) / r.height, ids.value[1])
}
function start(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary || disabled.value || pointer.value !== undefined) return
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(e.pointerId)
  pointer.value = e.pointerId
  move(e)
}
function finish(e?: PointerEvent) {
  if (pointer.value === undefined || (e && pointer.value !== e.pointerId)) return
  pointer.value = undefined
  void gestures.lift([...ids.value])
}
watch(
  () => recording,
  (on) => {
    if (!on) pointer.value = undefined
  },
  { flush: 'sync' }
)
onBeforeUnmount(() => finish())
function resetAxis(index: number) {
  if (disabled.value || pointer.value !== undefined) return
  const p = selected.value[index]
  if (!p) return
  focus(index)
  gestures.input(p.default, p.id)
  void gestures.lift([p.id])
}
function nudgeAxisWheel(index: number, event: WheelEvent) {
  if (disabled.value || pointer.value !== undefined) return
  const p = selected.value[index]
  if (!p) return
  const rawDelta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!rawDelta) return
  const step = p.steps ? 1 / p.steps : event.shiftKey ? 0.005 : 0.02
  const next = Math.max(0, Math.min(1, values.value[index] + (rawDelta < 0 ? step : -step)))
  if (next === values.value[index]) return
  focus(index)
  gestures.input(next, p.id)
  void gestures.lift([p.id])
}
function onSurfaceWheel(event: WheelEvent) {
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.altKey
  nudgeAxisWheel(horizontal ? 0 : 1, event)
}
function resetBoth() {
  if (disabled.value || pointer.value !== undefined) return
  for (const p of selected.value) gestures.input(p.default, p.id)
  void gestures.lift([...ids.value])
}
function nudge(e: KeyboardEvent) {
  if (disabled.value || pointer.value !== undefined) return
  if (
    e.key === 'Home' ||
    (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === '0' || e.code === 'KeyR'))
  ) {
    e.preventDefault()
    resetBoth()
    return
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
    if (e.code === 'KeyS') {
      e.preventDefault()
      swapAxes()
      return
    }
    if (e.key === '1' || e.code === 'KeyX') {
      e.preventDefault()
      focus(0)
      return
    }
    if (e.key === '2' || e.code === 'KeyY') {
      e.preventDefault()
      focus(1)
      return
    }
  }
  if (!e.ctrlKey && !e.metaKey && (e.key === 'PageUp' || e.key === 'PageDown')) {
    e.preventDefault()
    const axisIdx = e.altKey ? 0 : 1
    const p = selected.value[axisIdx]
    const delta = p.steps ? Math.max(1 / p.steps, 0.1) : 0.1
    focus(axisIdx)
    gestures.input(
      Math.max(0, Math.min(1, values.value[axisIdx] + (e.key === 'PageUp' ? delta : -delta))),
      p.id
    )
    void gestures.lift([p.id])
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
  e.preventDefault()
  const i = e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? 0 : 1
  const p = selected.value[i]
  const delta = p.steps ? 1 / p.steps : e.shiftKey ? 0.001 : 0.01
  focus(i)
  gestures.input(
    values.value[i] + (e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -delta : delta),
    p.id
  )
  void gestures.lift([p.id])
}
</script>
<template>
  <div class="xy">
    <div
      class="surface"
      tabindex="0"
      role="group"
      :aria-label="t('mixtape.studio.vstMoveXY')"
      :aria-disabled="disabled"
      data-vst-pad
      :class="{ recording }"
      :style="{ '--x': values[0] * 100 + '%', '--y': (1 - values[1]) * 100 + '%' }"
      @pointerdown.prevent="start"
      @pointerenter="padHovered = true"
      @pointerleave="padHovered = false"
      @focus="padFocused = true"
      @blur="padFocused = false"
      @pointermove="move"
      @pointerup="finish"
      @pointercancel="finish"
      @lostpointercapture="finish"
      @dblclick.stop="resetBoth"
      @wheel.prevent="onSurfaceWheel"
      @keydown="nudge"
    >
      <svg v-if="path" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline :points="path" vector-effect="non-scaling-stroke" />
      </svg>
      <i />
      <output v-if="pointer !== undefined || padHovered || padFocused" class="xy-readout">
        {{ Math.round(values[0] * 100) }}% · {{ Math.round(values[1] * 100) }}%
      </output>
    </div>
    <div class="axes">
      <div v-for="(axis, i) in axes" :key="axis" class="axis">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :aria-pressed="v.param.value?.id === ids[i]"
          :title="t('mixtape.studio.vstAxisSwapHint', { name: selected[i].name })"
          shortcut="S"
          @click="focus(i)"
          @dblclick.stop="swapAxes"
          >{{ axis }}</BubbleBoxTrigger
        >
        <select
          :aria-label="t('mixtape.studio.vstAxis', { axis })"
          :data-vst-axis="axis"
          :value="ids[i]"
          :disabled="recording || disabled || pointer !== undefined"
          @change="assign(i, $event)"
          @wheel.prevent="onAxisSelectWheel(i, $event)"
        >
          <option v-for="p in params" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <output
          class="axis-value"
          @dblclick.stop="resetAxis(i)"
          @wheel.prevent="nudgeAxisWheel(i, $event)"
          >{{ (values[i] * 100).toFixed(1) }}%</output
        >
      </div>
    </div>
  </div>
</template>
<style scoped>
.xy {
  display: grid;
  grid-template-columns: minmax(72px, 1fr) minmax(148px, 43%);
  gap: 10px;
  flex: 1;
  min-height: 44px;
  container-type: inline-size;
}
.surface {
  position: relative;
  min-width: 0;
  cursor: crosshair;
  touch-action: none;
  border: 1px solid var(--border);
  color: var(--studio-sample);
  --grid: color-mix(in srgb, var(--text) 14%, transparent);
  background:
    linear-gradient(to right, var(--grid) 1px, transparent 1px) center/12.5% 100%,
    linear-gradient(var(--grid) 1px, transparent 1px) center/100% 25%,
    var(--waveform-bg);
}
svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  opacity: 0.65;
}
.surface.recording {
  color: var(--studio-transition);
}
.surface::before,
.surface::after,
i {
  content: '';
  position: absolute;
  pointer-events: none;
  background: currentColor;
}
.surface::before {
  left: var(--x);
  top: 0;
  bottom: 0;
  width: 1px;
}
.surface::after {
  top: var(--y);
  left: 0;
  right: 0;
  height: 1px;
}
i {
  left: clamp(5px, var(--x), calc(100% - 5px));
  top: clamp(5px, var(--y), calc(100% - 5px));
  width: 10px;
  height: 10px;
  border: 1px solid var(--waveform-bg);
  border-radius: 50%;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 22%, transparent);
  z-index: 1;
}
.xy-readout {
  position: absolute;
  right: 3px;
  bottom: 2px;
  width: auto;
  padding: 0 4px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--bg-elev) 84%, transparent);
  color: var(--text);
  font-size: 9px;
  line-height: 13px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  z-index: 2;
}
.axes {
  display: grid;
  gap: 3px;
  align-content: center;
  min-width: 0;
}
.axis {
  display: flex;
  gap: 4px;
  align-items: center;
  min-width: 0;
}
button,
select {
  font: inherit;
  height: 20px;
  color: inherit;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
}
button {
  width: 22px;
  cursor: pointer;
  padding: 0;
}
button:hover,
button[aria-pressed='true'] {
  color: var(--studio-sample);
  border-color: currentColor;
}
select {
  min-width: 0;
  flex: 1;
}
output {
  width: 6ch;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
:focus-visible {
  outline: 1px solid var(--studio-transition);
}
@container (max-width:350px) {
  output {
    display: none;
  }
}
</style>
