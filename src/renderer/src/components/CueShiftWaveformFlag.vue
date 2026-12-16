<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '@renderer/utils/translate'
import type { CueShift } from '@renderer/composables/horizontalBrowse/useCueShift'
const props = defineProps<{ shift: CueShift; start: number; duration: number }>()
const overlay = ref<HTMLElement | null>(null)
let drag: { id: number; x: number; origin: number; msPerPx: number } | null = null
const leftPct = (ms: number) =>
  props.duration > 0
    ? (((props.shift.reference?.sec ?? 0) + ms / 1000 - props.start) / props.duration) * 100
    : 0
const left = (ms: number) => `${leftPct(ms)}%`
const alignRight = computed(() => leftPct(props.shift.ms ?? 0) > 85)
const currentMs = computed(() => props.shift.ms ?? 0)
const clearDrag = () => {
  drag = null
}
function begin(e: PointerEvent) {
  const width = overlay.value?.getBoundingClientRect().width
  if (!width || props.duration <= 0 || !e.isPrimary || e.button !== 0) return
  const flag = e.currentTarget as HTMLElement
  flag.focus({ preventScroll: true })
  try {
    flag.setPointerCapture(e.pointerId)
  } catch {
    // Ignore synthetic or detached pointer capture errors
  }
  drag = {
    id: e.pointerId,
    x: e.clientX,
    origin: props.shift.ms ?? 0,
    msPerPx: (props.duration * 1000) / width
  }
}
function move(e: PointerEvent) {
  if (drag?.id === e.pointerId)
    props.shift.setInput(String(drag.origin + Math.round((e.clientX - drag.x) * drag.msPerPx)))
}
function end(e: PointerEvent) {
  if (drag?.id !== e.pointerId) return
  if (e.type === 'pointerup') move(e)
  const flag = e.currentTarget as HTMLElement | null
  try {
    if (flag?.hasPointerCapture?.(e.pointerId)) flag.releasePointerCapture(e.pointerId)
  } catch {
    // Ignore pointer capture release errors
  }
  drag = null
}
function nudge(e: KeyboardEvent, direction: -1 | 1) {
  const step = e.shiftKey ? 10 : 1
  props.shift.setInput(String((props.shift.ms ?? 0) + direction * step))
}
onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('blur', clearDrag)
})
onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('blur', clearDrag)
  clearDrag()
})
</script>
<template>
  <div ref="overlay" class="shift-overlay" :style="{ '--cue-color': shift.reference?.color }">
    <i v-if="shift.ms" class="ghost" :style="{ left: left(0) }" />
    <div
      class="marker"
      :class="{ 'marker--align-right': alignRight }"
      :style="{ left: left(currentMs) }"
    >
      <button
        type="button"
        role="slider"
        :aria-label="t('audioEdit.shiftDrag')"
        :aria-valuemin="shift.bounds?.minMs"
        :aria-valuemax="shift.bounds?.maxMs"
        :aria-valuenow="currentMs"
        :aria-valuetext="`${currentMs} ms`"
        @pointerdown.stop.prevent="begin"
        @pointermove="move"
        @pointerup="end"
        @pointercancel="end"
        @lostpointercapture="clearDrag"
        @keydown.left.stop.prevent="nudge($event, -1)"
        @keydown.right.stop.prevent="nudge($event, 1)"
      >
        {{ shift.reference?.label }}
      </button>
    </div>
  </div>
</template>
<style scoped>
.shift-overlay {
  position: absolute;
  inset: 0;
  z-index: 7;
  overflow: hidden;
  pointer-events: none;
}
.ghost,
.marker {
  position: absolute;
  top: 0;
  bottom: 0;
}
.ghost {
  border-left: 2px dashed var(--text-weak);
  filter: drop-shadow(0 0 1px var(--waveform-bg));
}
.marker {
  border-left: 2px solid var(--cue-color);
  filter: drop-shadow(0 0 1px var(--waveform-bg));
}
button {
  position: absolute;
  top: 2px;
  left: 0;
  pointer-events: auto;
  touch-action: none;
  cursor: ew-resize;
  white-space: nowrap;
  border: 1px solid var(--cue-color);
  border-radius: 2px 4px 4px 2px;
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 0 0 1px var(--text);
  padding: 2px 6px;
  font-size: 10px;
  font-weight: 700;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.marker--align-right button {
  left: auto;
  right: 0;
  border-radius: 4px 2px 2px 4px;
}
</style>
