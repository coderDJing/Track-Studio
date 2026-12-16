<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatTransitionTime } from '@shared/playerTime'
import type { useStudioLoopRegion } from '../../composables/mixtape/useStudioLoopRegion'
import type { LoopPart } from '../../composables/mixtape/studioLoopEdit'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  region: ReturnType<typeof useStudioLoopRegion>
  position: { left: string; width: string }
}>()
const emit = defineEmits<{ seek: [sec: number] }>()
const { t } = useI18n()
const grip = shallowRef<{ id: number; x: number; part: LoopPart; el: HTMLElement }>()
const loopParts = ['start', 'move', 'end'] as const
const stepFlash = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function triggerFlash() {
  stepFlash.value = true
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    stepFlash.value = false
  }, 850)
}
const activeSpan = computed(
  () => props.region.draft.value ?? (stepFlash.value ? props.region.range.value : null)
)
function begin(e: PointerEvent, part: LoopPart) {
  if (grip.value || !e.isPrimary || e.button !== 0 || e.shiftKey) return
  e.stopPropagation()
  e.preventDefault()
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(e.pointerId)
  grip.value = { el, part, id: e.pointerId, x: e.clientX }
}
function move(e: PointerEvent) {
  if (!grip.value || e.pointerId !== grip.value.id) return
  e.stopPropagation()
  const dx = e.clientX - grip.value.x
  if (Math.abs(dx) < 2) props.region.cancel()
  else props.region.adjust(grip.value.part, dx, e.altKey)
}
function finish(e: PointerEvent) {
  if (!grip.value || e.pointerId !== grip.value.id) return
  move(e)
  grip.value = undefined
  props.region.applyDraft()
}
function cancel() {
  if (!grip.value) return
  const { el, id } = grip.value
  grip.value = undefined
  props.region.cancel()
  if (el.hasPointerCapture(id)) el.releasePointerCapture(id)
}
function key(e: KeyboardEvent, part: LoopPart) {
  if (e.key === 'Escape' && grip.value) cancel()
  else if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']')
  ) {
    const idx = loopParts.indexOf(part)
    const dir = e.code === 'BracketRight' || e.key === ']' ? 1 : -1
    const nextPart = loopParts[(idx + dir + loopParts.length) % loopParts.length]
    const host = (e.currentTarget as HTMLElement | null)?.closest('.loop-band')
    host
      ?.querySelector<HTMLButtonElement>(`[data-loop-grip="${nextPart}"]`)
      ?.focus({ preventScroll: true })
  } else if (
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight' ||
    e.key === 'PageUp' ||
    e.key === 'PageDown'
  ) {
    const forward = e.key === 'ArrowRight' || e.key === 'PageUp'
    const coarse = e.shiftKey || e.key === 'PageUp' || e.key === 'PageDown'
    triggerFlash()
    props.region.step(part, (forward ? 1 : -1) * (coarse ? 4 : 1))
  } else if (e.key === 'Delete' || e.key === 'Backspace') props.region.clear()
  else if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    (e.key === 'l' || e.key === 'L' || (part === 'move' && e.key === 'Enter'))
  )
    props.region.toggle()
  else if (e.key === 'Home' && props.region.start.value !== null)
    emit('seek', props.region.start.value)
  else if (e.key === 'End' && props.region.end.value !== null) emit('seek', props.region.end.value)
  else return
  e.preventDefault()
  e.stopPropagation()
}
function handleGripDblClick(part: LoopPart) {
  if (part === 'move') {
    props.region.toggle()
    return
  }
  const sec = props.region[part].value
  if (sec !== null) emit('seek', sec)
}
function handleGripWheel(e: WheelEvent, part: LoopPart) {
  if (grip.value || !e.deltaY) return
  const dir = e.deltaY < 0 ? 1 : -1
  triggerFlash()
  props.region.step(part, dir * (e.shiftKey ? 4 : 1))
}
watch(props.region.range, cancel)
onBeforeUnmount(() => {
  clearTimeout(flashTimer)
  cancel()
})
</script>
<template>
  <div class="loop-band" :class="{ 'is-inactive': !region.active.value }" :style="position">
    <BubbleBoxTrigger
      v-for="part in ['start', 'move', 'end'] as const"
      :key="part"
      tag="button"
      type="button"
      :data-loop-grip="part"
      :aria-label="t('mixtape.studio.loopEdit.' + part)"
      :title="
        grip || region.draft.value
          ? ''
          : t('mixtape.studio.loopEdit.' + part) + ' · ' + t('mixtape.studio.loopEdit.hint')
      "
      @pointerdown="begin($event, part)"
      @pointermove="move"
      @pointerup="finish"
      @pointercancel="cancel"
      @lostpointercapture="cancel"
      @keydown="key($event, part)"
      @wheel.prevent.stop="handleGripWheel($event, part)"
      @dblclick.stop="handleGripDblClick(part)"
      @click.stop
      @mousedown.stop
    />
  </div>
  <output
    v-if="activeSpan"
    :style="{ left: `clamp(96px, calc(${position.left} + ${position.width} / 2), 100% - 96px)` }"
    >{{ formatTransitionTime(activeSpan.start) }} – {{ formatTransitionTime(activeSpan.end) }} ·
    {{ formatTransitionTime(activeSpan.end - activeSpan.start) }}</output
  >
</template>
<style scoped>
.loop-band {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  box-sizing: border-box;
  border-inline: 1px solid var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 17%, transparent);
}
.loop-band.is-inactive {
  border-inline-style: dashed;
  background: color-mix(in srgb, var(--studio-amber) 7%, transparent);
  opacity: 0.72;
}
button {
  position: absolute;
  pointer-events: auto;
  top: 0;
  height: 100%;
  width: 9px;
  padding: 0;
  border: 0;
  background: transparent;
  touch-action: none;
  cursor: ew-resize;
}
button::before {
  content: '';
  position: absolute;
  inset: 0 2px 32%;
  background: var(--studio-amber);
  border-radius: 0 0 2px 2px;
}
button:hover::before,
button:focus-visible::before {
  background: var(--text);
}
[data-loop-grip='start'] {
  right: 100%;
  margin-right: -2px;
}
[data-loop-grip='end'] {
  left: 100%;
  margin-left: -2px;
}
[data-loop-grip='move'] {
  left: 0;
  right: 0;
  width: 100%;
  height: 9px;
  cursor: grab;
}
[data-loop-grip='move']::before {
  inset: 0 0 auto;
  height: 3px;
}
[data-loop-grip='move']:active {
  cursor: grabbing;
}
output {
  position: absolute;
  top: 5px;
  z-index: 6;
  pointer-events: none;
  transform: translateX(-50%);
  background: var(--bg-elev);
  color: var(--text);
  white-space: nowrap;
  padding: 1px 5px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>
