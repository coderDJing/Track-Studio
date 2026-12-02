<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@renderer/utils/translate'
import type { CueShift } from '@renderer/composables/horizontalBrowse/useCueShift'
const props = defineProps<{ shift: CueShift; start: number; duration: number }>()
const overlay = ref<HTMLElement | null>(null)
let drag: { id: number; x: number; origin: number; msPerPx: number } | null = null
const left = (ms: number) =>
  (((props.shift.reference?.sec ?? 0) + ms / 1000 - props.start) / props.duration) * 100 + '%'
function begin(e: PointerEvent) {
  const width = overlay.value?.getBoundingClientRect().width
  if (!width || !e.isPrimary || e.button !== 0) return
  const flag = e.currentTarget as HTMLElement
  flag.setPointerCapture(e.pointerId)
  drag = {
    id: e.pointerId,
    x: e.clientX,
    origin: props.shift.ms ?? 0,
    msPerPx: (props.duration * 1000) / width
  }
}
function move(e: PointerEvent) {
  if (drag?.id === e.pointerId)
    props.shift.input = String(drag.origin + Math.round((e.clientX - drag.x) * drag.msPerPx))
}
</script>
<template>
  <div ref="overlay" class="shift-overlay" :style="{ '--cue-color': shift.reference?.color }">
    <i v-if="shift.ms" class="ghost" :style="{ left: left(0) }" />
    <div class="marker" :style="{ left: left(shift.ms ?? 0) }">
      <button
        type="button"
        :aria-label="t('audioEdit.shiftDrag')"
        @pointerdown.stop.prevent="begin"
        @pointermove="move"
        @pointerup="move"
        @lostpointercapture="drag = null"
        @keydown.left.prevent="shift.input = String((shift.ms ?? 0) - 1)"
        @keydown.right.prevent="shift.input = String((shift.ms ?? 0) + 1)"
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
  z-index: 4;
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
</style>
