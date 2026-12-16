<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  lastSwapBeat,
  type studioHandoffStyle,
  type LaneSwap,
  type SwapTiming
} from '../../composables/mixtape/studioHandoffStyle'
import { studioToneParams } from '../../composables/mixtape/studioTransitionControls'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  model: NonNullable<ReturnType<typeof studioHandoffStyle>>
  swap: LaneSwap
  start: number
  scale: number
  disabled: boolean
}>()
const emit = defineEmits<{
  change: [param: LaneSwap['param'], value: SwapTiming]
  preview: [param: LaneSwap['param'], value?: SwapTiming]
}>()
const { t } = useI18n()
const draft = ref<number>()
const stepFlash = ref(false)
let stepFlashTimer: number | undefined
function flashBeatReadout() {
  stepFlash.value = true
  window.clearTimeout(stepFlashTimer)
  stepFlashTimer = window.setTimeout(() => {
    stepFlash.value = false
  }, 800)
}
const beat = computed(() => draft.value ?? props.swap.timing.beat)
const gap = computed(() => props.swap.timing.gap)
const pos = (b: number) => (props.model.timeAt(b) - props.start) * props.scale
const lane = computed(() => t(studioToneParams.find((p) => p.id === props.swap.param)!.label))
const hint = computed(() =>
  t('mixtape.studio.swapMove', { lane: lane.value, beat: Number((beat.value + 1).toFixed(2)) })
)
let drag: { el: HTMLElement; id: number; sec: number; x: number } | undefined
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.preventDefault()
  e.stopImmediatePropagation()
  cancel()
}
function cancel() {
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('blur', cancel)
  const saved = drag
  drag = undefined
  draft.value = undefined
  if (saved?.el.hasPointerCapture(saved.id)) saved.el.releasePointerCapture(saved.id)
  if (saved) emit('preview', props.swap.param)
}
function begin(e: PointerEvent) {
  if (props.disabled || !e.isPrimary || e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  drag = { el, id: e.pointerId, sec: props.model.timeAt(beat.value), x: e.clientX }
  el.setPointerCapture(e.pointerId)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', cancel)
  el.querySelector('button')?.focus({ preventScroll: true })
}
function bounded(b: number) {
  return Math.min(lastSwapBeat(props.model.beats), Math.max(gap.value + 1, Math.round(b)))
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId || props.disabled) return
  if (Math.abs(e.clientX - drag.x) < 2) {
    if (draft.value !== undefined) {
      draft.value = undefined
      emit('preview', props.swap.param)
    }
    return
  }
  const b = bounded(props.model.beatAt(drag.sec + (e.clientX - drag.x) / props.scale))
  if (b <= gap.value || b === draft.value) return
  draft.value = b
  emit('preview', props.swap.param, { beat: b, gap: gap.value })
}
function finish(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return
  move(e)
  const b = draft.value
  cancel()
  if (!props.disabled && b !== undefined && b !== props.swap.timing.beat)
    emit('change', props.swap.param, { beat: b, gap: gap.value })
}
function step(delta: number) {
  if (props.disabled) return
  const b = bounded(beat.value + delta)
  if (b > gap.value && b !== beat.value) {
    flashBeatReadout()
    emit('change', props.swap.param, { beat: b, gap: gap.value })
  }
}
function resetCenter() {
  if (props.disabled) return
  const center = bounded(props.model.beats / 2)
  if (center > gap.value && center !== beat.value) {
    flashBeatReadout()
    emit('change', props.swap.param, { beat: center, gap: gap.value })
  }
}
function handleGripKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    cancel()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Home' || (!e.shiftKey && (e.key === '0' || (!e.repeat && e.code === 'KeyR')))) {
    if (props.disabled) return
    e.preventDefault()
    e.stopPropagation()
    resetCenter()
    return
  }
  if (e.key === 'End') {
    if (props.disabled) return
    e.preventDefault()
    e.stopPropagation()
    const maxBeat = lastSwapBeat(props.model.beats)
    if (maxBeat > gap.value && maxBeat !== beat.value) {
      flashBeatReadout()
      emit('change', props.swap.param, { beat: maxBeat, gap: gap.value })
    }
    return
  }
  const right =
    e.key === 'ArrowRight' || e.key === 'PageUp' || e.code === 'BracketRight' || e.key === ']'
  const left =
    e.key === 'ArrowLeft' || e.key === 'PageDown' || e.code === 'BracketLeft' || e.key === '['
  if (!left && !right) return
  e.preventDefault()
  e.stopPropagation()
  const coarse = e.shiftKey || e.key === 'PageUp' || e.key === 'PageDown'
  step((right ? 1 : -1) * (coarse ? 4 : 1))
}
function handleGripWheel(e: WheelEvent) {
  if (props.disabled || drag || !e.deltaY) return
  step((e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 4 : 1))
}
watch([() => props.model, () => props.disabled, () => props.scale], cancel)
onUnmounted(() => {
  window.clearTimeout(stepFlashTimer)
  cancel()
})
</script>
<template>
  <i
    v-if="gap"
    class="bass-gap"
    :style="{ left: pos(beat - gap) + 'px', width: pos(beat) - pos(beat - gap) + 'px' }"
  />
  <div
    class="bass-pivot"
    :data-swap-lane="swap.param"
    :class="{ enabled: !disabled }"
    :style="{ left: pos(beat) + 'px' }"
    @pointerdown.stop.prevent="begin"
    @pointermove.stop="move"
    @pointerup.stop="finish"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
  >
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      class="bass-grip"
      type="button"
      role="slider"
      :title="hint"
      :aria-label="t('mixtape.studio.swapGrip', { lane })"
      :aria-valuemin="gap + 2"
      :aria-valuemax="lastSwapBeat(model.beats) + 1"
      :aria-valuenow="Number((beat + 1).toFixed(3))"
      :aria-valuetext="hint"
      :disabled="disabled"
      @dblclick.stop="resetCenter"
      @wheel.prevent.stop="handleGripWheel"
      @keydown="handleGripKeydown"
    >
      <svg viewBox="0 0 16 12" aria-hidden="true"><path d="M1 6h14M5 2 1 6l4 4m6-8 4 4-4 4" /></svg
      >{{ t('mixtape.studio.swapGrip', { lane })
      }}<template v-if="draft !== undefined || stepFlash">
        · {{ Number((beat + 1).toFixed(1)) }}</template
      >
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.bass-pivot,
.bass-gap {
  position: absolute;
  inset-block: 0;
  margin-left: -2px;
  pointer-events: none;
}
.bass-pivot {
  border-left: 1px solid var(--studio-amber);
  z-index: 2;
}
.bass-pivot.enabled::before {
  content: '';
  position: absolute;
  inset-block: 0;
  left: -5px;
  width: 9px;
  cursor: ew-resize;
  pointer-events: auto;
  touch-action: none;
}
.bass-pivot.enabled:hover::before {
  background: color-mix(in srgb, var(--studio-amber) 16%, transparent);
}
.bass-gap {
  background: color-mix(in srgb, var(--studio-amber) 14%, transparent);
  border-left: 1px dashed var(--studio-amber);
}
.bass-grip {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
  border: 1px solid var(--studio-amber);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--studio-amber);
  height: 19px;
  padding: 0 4px;
  font-size: 10px;
  cursor: ew-resize;
  touch-action: none;
  pointer-events: auto;
}
.bass-grip:focus-visible {
  outline: 2px solid var(--studio-transition);
}
.bass-grip:disabled {
  opacity: 0.6;
}
.bass-grip svg {
  width: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
</style>
