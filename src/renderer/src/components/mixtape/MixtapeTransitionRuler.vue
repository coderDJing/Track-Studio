<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatTransitionTime } from '@shared/playerTime'
import type { useTransitionMove } from '@renderer/composables/mixtape/useTransitionMove'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  move: ReturnType<typeof useTransitionMove>
  rangeStyle?: { left: string; width: string }
}>()
const { t } = useI18n()
const delta = ref(0)
const stepFlash = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function triggerFlash() {
  stepFlash.value = true
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    stepFlash.value = false
  }, 850)
}
onBeforeUnmount(() => clearTimeout(flashTimer))
let gesture: { id: number; x: number; el: HTMLElement } | undefined
const model = computed(() => props.move.plan.value)
const hint = computed(() =>
  t(props.move.room.value ? 'mixtape.transitionMove.hint' : 'mixtape.transitionMove.noRoom')
)
const barStyle = computed(() =>
  model.value
    ? props.move.style({
        start: model.value.first + delta.value,
        end: model.value.last + delta.value
      })
    : undefined
)
function cancel() {
  const g = gesture
  gesture = undefined
  delta.value = 0
  if (g?.el.hasPointerCapture(g.id)) g.el.releasePointerCapture(g.id)
}
function begin(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary || props.move.disabled.value || !props.move.room.value) return
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(e.pointerId)
  gesture = { id: e.pointerId, x: e.clientX, el }
}
function update(e: PointerEvent) {
  if (gesture?.id === e.pointerId) delta.value = props.move.offset(e.clientX - gesture.x, 'px')
}
function finish(e: PointerEvent) {
  if (gesture?.id !== e.pointerId) return
  update(e)
  const amount = delta.value
  cancel()
  void props.move.move(amount)
}
function step(direction: number) {
  if (!props.move.disabled.value && props.move.room.value) {
    triggerFlash()
    void props.move.move(props.move.offset(direction, 'beat'))
  }
}
function onWheel(e: WheelEvent) {
  if (!e.deltaY || gesture) return
  step((e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 4 : 1))
}
function onKeydown(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
  if (e.key === 'Escape') {
    e.preventDefault()
    cancel()
  } else if (
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight' ||
    e.key === 'PageUp' ||
    e.key === 'PageDown' ||
    e.code === 'BracketLeft' ||
    e.code === 'BracketRight' ||
    e.key === '[' ||
    e.key === ']'
  ) {
    e.preventDefault()
    const forward =
      e.key === 'ArrowRight' || e.key === 'PageUp' || e.code === 'BracketRight' || e.key === ']'
    const coarse = e.shiftKey || e.key === 'PageUp' || e.key === 'PageDown'
    step((forward ? 1 : -1) * (coarse ? 4 : 1))
  }
}
watch([model, () => props.move.disabled.value], cancel)
</script>
<template>
  <i class="audition-ruler-range" :style="rangeStyle" aria-hidden="true" />
  <bubbleBoxTrigger
    v-if="model"
    tag="button"
    type="button"
    class="transition-move-bar"
    :style="barStyle"
    :title="delta ? '' : hint"
    :aria-label="hint"
    :aria-disabled="move.disabled.value || !move.room.value"
    @pointerdown.stop.prevent="begin"
    @pointermove="update"
    @pointerup.stop="finish"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
    @mousedown.stop
    @click.stop
    @wheel.prevent.stop="onWheel"
    @keydown.stop="onKeydown"
  >
    <output v-if="delta || stepFlash" class="transition-move-readout"
      >{{ formatTransitionTime(model.first + delta) }} –
      {{ formatTransitionTime(model.last + delta) }}</output
    >
  </bubbleBoxTrigger>
</template>
<style scoped>
.transition-move-bar {
  position: absolute;
  bottom: 0;
  height: 10px;
  min-width: 10px;
  padding: 0;
  border: 0;
  z-index: 4;
  cursor: ew-resize;
  touch-action: none;
  background: transparent;
}
.transition-move-bar[aria-disabled='true'] {
  cursor: default;
}
.transition-move-bar::after {
  content: '';
  position: absolute;
  inset: auto 0 1px;
  height: 3px;
  border-radius: 3px;
  background: var(--accent);
}
.transition-move-bar:hover::after,
.transition-move-bar:focus-visible::after {
  height: 5px;
}
.transition-move-readout {
  position: absolute;
  bottom: 11px;
  left: 50%;
  transform: translateX(-50%);
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--accent);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
</style>
