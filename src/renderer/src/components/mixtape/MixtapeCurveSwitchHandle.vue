<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { resolveMagneticEnvelopeTime } from '@renderer/composables/mixtape/gainEnvelopeEditing'
import type { PairedSwitch } from '@renderer/composables/mixtape/transitionCurveSwitch'
import type { TransitionRange } from '@renderer/composables/mixtape/transitionPresets'

const props = defineProps<{
  cut: PairedSwitch
  time: number
  range: TransitionRange
  beats: number[]
  snap: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ preview: [time: number]; commit: [time: number]; cancel: [] }>()
const { t } = useI18n()
const isDragging = ref(false)
const flashActive = ref(false)
let flashTimer: number | undefined
function triggerFlash() {
  flashActive.value = true
  window.clearTimeout(flashTimer)
  flashTimer = window.setTimeout(() => {
    flashActive.value = false
  }, 800)
}
const readoutLabel = computed(() => `+${Math.max(0, props.time - props.range.start).toFixed(2)} s`)
let drag:
  { id: number; x: number; scale: number; target: HTMLElement; latched: number | null } | undefined
function begin(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0 || props.disabled) return
  const target = e.currentTarget as HTMLElement
  const width = target.parentElement?.getBoundingClientRect().width
  if (!width) return
  target.focus({ preventScroll: true })
  target.setPointerCapture(e.pointerId)
  isDragging.value = true
  drag = {
    id: e.pointerId,
    x: e.clientX,
    target,
    scale: width / (props.range.end - props.range.start),
    latched: null
  }
}
function at(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  const result = resolveMagneticEnvelopeTime({
    sec: props.cut.time + (e.clientX - drag.x) / drag.scale,
    grid: props.beats.map((sec) => ({ sec })),
    pxPerSec: drag.scale,
    enabled: props.snap && !e.altKey,
    latched: drag.latched,
    min: props.cut.min,
    max: props.cut.max
  })
  drag.latched = result.latched
  return result.sec
}
function move(e: PointerEvent) {
  const time = at(e)
  if (time !== undefined) emit('preview', time)
}
function cancel() {
  isDragging.value = false
  if (!drag) return
  const { target, id } = drag
  drag = undefined
  if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
  emit('cancel')
}
function end(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  const time = drag.x === e.clientX ? undefined : at(e)
  cancel()
  if (time !== undefined) emit('commit', time)
}
function nudge(direction: number, steps = 1) {
  if (props.disabled) return
  const available = props.beats.filter((t) => t >= props.cut.min && t <= props.cut.max)
  const candidates =
    direction === 1
      ? available.filter((t) => t > props.time + 0.0002)
      : available.filter((t) => t < props.time - 0.0002).reverse()
  const time = candidates[Math.min(steps - 1, candidates.length - 1)]
  if (time !== undefined) {
    triggerFlash()
    emit('commit', time)
  }
}
function resetCenter() {
  if (props.disabled) return
  const mid = (props.range.start + props.range.end) / 2
  const available = props.beats.filter((t) => t >= props.cut.min && t <= props.cut.max)
  const nearest = available.reduce<number | undefined>(
    (best, sec) => (best === undefined || Math.abs(sec - mid) < Math.abs(best - mid) ? sec : best),
    undefined
  )
  const target = nearest ?? Math.min(props.cut.max, Math.max(props.cut.min, mid))
  if (Math.abs(target - props.time) > 0.0002) {
    triggerFlash()
    emit('commit', target)
  }
}
function handleWheel(e: WheelEvent) {
  if (props.disabled || drag || !e.deltaY) return
  nudge(e.deltaY < 0 ? 1 : -1, e.shiftKey ? 4 : 1)
}
function onSwitchKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    cancel()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Home' || (!e.shiftKey && (e.key === '0' || (!e.repeat && e.code === 'KeyR')))) {
    e.preventDefault()
    resetCenter()
    return
  }
  const right =
    e.key === 'ArrowRight' || e.key === 'PageUp' || e.code === 'BracketRight' || e.key === ']'
  const left =
    e.key === 'ArrowLeft' || e.key === 'PageDown' || e.code === 'BracketLeft' || e.key === '['
  if (!left && !right) return
  e.preventDefault()
  const coarse = e.shiftKey || e.key === 'PageUp' || e.key === 'PageDown'
  nudge(right ? 1 : -1, coarse ? 4 : 1)
}
watch([() => props.cut, () => props.disabled], cancel)
onBeforeUnmount(() => {
  window.clearTimeout(flashTimer)
  cancel()
})
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    class="switch-handle"
    :aria-label="t('mixtape.audition.pairedCut')"
    :title="t('mixtape.audition.pairedCut')"
    :aria-disabled="disabled"
    :style="{ left: ((time - range.start) / (range.end - range.start)) * 100 + '%' }"
    @pointerdown.stop.prevent="begin"
    @pointermove="move"
    @pointerup="end"
    @lostpointercapture="cancel"
    @pointercancel="cancel"
    @dblclick.stop="resetCenter"
    @wheel.prevent.stop="handleWheel"
    @keydown.stop="onSwitchKeydown"
  >
    <span aria-hidden="true">↔</span>
    <output v-if="isDragging || flashActive" class="switch-readout">{{ readoutLabel }}</output>
  </BubbleBoxTrigger>
</template>
<style scoped>
.switch-readout {
  position: absolute;
  bottom: calc(100% + 2px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  padding: 0 4px;
  border-radius: 2px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 9px;
  font-weight: 600;
  line-height: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
.switch-handle {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  min-width: 14px;
  height: 14px;
  padding: 0 1px;
  line-height: 11px;
  font-size: 11px;
  font-weight: bold;
  cursor: ew-resize;
  border: 1px solid currentColor;
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--mix-tab-accent, var(--accent));
  touch-action: none;
}
.switch-handle:focus-visible {
  outline: 1px solid var(--text);
  outline-offset: 1px;
}
</style>
