<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { keyRamp, type KeyChange } from '@shared/mixtapeKeyChange'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  row: TransitionDirectoryRow
  change: KeyChange
  control?: StudioTransitionFxControls['keyControl']
  sourceDurationOf: Parameters<typeof transitionMusicalClock>[1]
  scale: number
  offset: number
  width: number
  busy: boolean
}>()
const { t } = useI18n()
const clock = computed(() => transitionMusicalClock(props.row.items[0], props.sourceDurationOf))
const start = computed(() => clock.value.beatAt(props.row.start))
const length = computed(() => Math.max(0.001, clock.value.beatAt(props.row.end) - start.value))
const draft = ref<number>()
const flashPivot = ref<number>()
let flashTimer: ReturnType<typeof setTimeout> | undefined
function triggerFlash(pivot: number) {
  clearTimeout(flashTimer)
  flashPivot.value = Math.min(1, Math.max(0, pivot))
  flashTimer = setTimeout(() => {
    flashPivot.value = undefined
  }, 900)
}
const ratio = computed(() => draft.value ?? props.change.pivot)
const ramp = computed(() => keyRamp({ ...props.change, pivot: ratio.value }, length.value))
const sec = (p: number) => clock.value.timeAt(start.value + length.value * p)
const px = (p: number) => props.offset + (sec(p) - props.row.start) * props.scale
const clip = (p: number) => Math.min(props.width, Math.max(0, px(p)))
const x = computed(() => px(ratio.value))
const label = computed(() =>
  [
    t('mixtape.studio.' + (props.change.mode === 'swap' ? 'keySwap' : 'keyManual')),
    t('mixtape.studio.keyPosition', { n: Number((length.value * ratio.value).toFixed(2)) }),
    t('mixtape.studio.keyTip')
  ].join(' · ')
)
let drag: { el: HTMLElement; id: number; x: number; sec: number } | undefined
function down(e: PointerEvent) {
  if (props.busy || !props.control || !e.isPrimary || e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  drag = { el, id: e.pointerId, x: e.clientX, sec: sec(props.change.pivot) }
  window.addEventListener('blur', cancel)
}
function move(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  const delta = e.clientX - drag.x
  if (Math.abs(delta) < 2) {
    draft.value = undefined
    return
  }
  const beat = clock.value.beatAt(drag.sec + delta / props.scale) - start.value
  draft.value = Math.min(
    1,
    Math.max(0, (length.value < 2 ? beat : Math.round(beat)) / length.value)
  )
}
function cancel() {
  const last = drag
  drag = undefined
  draft.value = undefined
  clearTimeout(flashTimer)
  flashPivot.value = undefined
  if (last?.el.hasPointerCapture(last.id)) last.el.releasePointerCapture(last.id)
  window.removeEventListener('blur', cancel)
}
function up(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return
  move(e)
  const next = draft.value
  cancel()
  if (next !== undefined) save(next)
}
function save(pivot: number, flash = false) {
  const clamped = Math.min(1, Math.max(0, pivot))
  if (!props.busy && props.control) {
    if (flash) triggerFlash(clamped)
    void props.control.save({ ...props.change, pivot: clamped })
  }
}
function nudgePivot(dir: -1 | 1, fine: boolean, beats = 1) {
  if (props.busy || !props.control || drag) return
  const stepBeats = fine ? 0.25 : beats
  const next = Math.min(1, Math.max(0, ratio.value + (dir * stepBeats) / length.value))
  if (Math.abs(next - ratio.value) < 0.0001) return
  save(next, true)
}
function handleWheel(e: WheelEvent) {
  nudgePivot(e.deltaY < 0 ? 1 : -1, e.shiftKey)
}
function onHandleKeydown(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.isComposing) return
  if (e.altKey && e.key === 'Home') {
    e.preventDefault()
    save(0, true)
    return
  }
  if (e.altKey) return
  if (e.key === 'Escape') {
    e.preventDefault()
    cancel()
  } else if (e.key === 'Home' || e.key === '0' || (!e.repeat && e.code === 'KeyR')) {
    e.preventDefault()
    save(0.5, true)
  } else if (e.key === 'End') {
    e.preventDefault()
    save(1, true)
  } else if (e.key === 'PageUp' || e.key === 'PageDown') {
    e.preventDefault()
    nudgePivot(e.key === 'PageUp' ? 1 : -1, false, 4)
  } else if (e.key === 'ArrowLeft' || e.code === 'BracketLeft' || e.key === '[') {
    e.preventDefault()
    nudgePivot(-1, e.shiftKey)
  } else if (e.key === 'ArrowRight' || e.code === 'BracketRight' || e.key === ']') {
    e.preventDefault()
    nudgePivot(1, e.shiftKey)
  }
}
const dragReadout = computed(() => {
  const activePivot = draft.value ?? flashPivot.value
  if (activePivot === undefined) return null
  return {
    leftPx: Math.max(24, Math.min(props.width - 24, px(activePivot))),
    text: t('mixtape.studio.keyPosition', { n: Number((length.value * activePivot).toFixed(2)) })
  }
})
watch(() => [props.row.start, props.row.end, props.change, props.control], cancel)
onBeforeUnmount(cancel)
</script>
<template>
  <span
    class="key-span"
    aria-hidden="true"
    :style="{ left: clip(ramp.start) + 'px', width: clip(ramp.end) - clip(ramp.start) + 'px' }"
  />
  <BubbleBoxTrigger
    v-if="control && (draft !== undefined || (x >= 0 && x <= width))"
    tag="button"
    type="button"
    class="key-handle"
    data-key-handle
    :style="{ left: x + 'px' }"
    :title="draft !== undefined ? '' : label"
    :aria-label="label"
    :aria-disabled="busy"
    @pointerdown.stop="down"
    @wheel.prevent.stop="handleWheel"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
    @keydown.stop="onHandleKeydown"
    @click.stop
    @dblclick.stop="save(0.5, true)"
  />
  <span
    v-else-if="x >= 0 && x <= width"
    class="key-handle"
    :style="{ left: x + 'px' }"
    aria-hidden="true"
  />
  <output v-if="dragReadout" class="key-readout" :style="{ left: dragReadout.leftPx + 'px' }">{{
    dragReadout.text
  }}</output>
</template>
<style scoped>
.key-span,
.key-handle {
  position: absolute;
  bottom: -3px;
  pointer-events: none;
  background: var(--studio-amber);
}
.key-span {
  height: 2px;
  opacity: 0.8;
}
.key-handle {
  width: 12px;
  height: 10px;
  transform: translateX(-50%);
  border: none;
  padding: 0;
  background: transparent;
  color: var(--studio-amber);
}
.key-handle::before {
  position: absolute;
  content: '';
  inset: 3px 2px 0;
  background: currentColor;
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}
button.key-handle {
  pointer-events: auto;
  cursor: ew-resize;
  touch-action: none;
}
button.key-handle:hover::before,
button.key-handle:focus-visible::before {
  inset: 0;
  color: var(--text);
}
.key-readout {
  position: absolute;
  bottom: 100%;
  margin-bottom: 2px;
  transform: translateX(-50%);
  z-index: 6;
  pointer-events: none;
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--studio-amber);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 2px 6px var(--mixtape-menu-shadow);
}
</style>
