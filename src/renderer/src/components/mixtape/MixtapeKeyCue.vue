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
function save(pivot: number) {
  if (!props.busy && props.control)
    void props.control.save({ ...props.change, pivot: Math.min(1, Math.max(0, pivot)) })
}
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
    :title="label"
    :aria-label="label"
    :aria-disabled="busy"
    @pointerdown.stop="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
    @keydown.esc.stop.prevent="cancel"
    @keydown.left.stop.prevent="save(ratio - 1 / length)"
    @keydown.right.stop.prevent="save(ratio + 1 / length)"
    @click.stop
    @dblclick.stop="save(0.5)"
  />
  <span
    v-else-if="x >= 0 && x <= width"
    class="key-handle"
    :style="{ left: x + 'px' }"
    aria-hidden="true"
  />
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
</style>
