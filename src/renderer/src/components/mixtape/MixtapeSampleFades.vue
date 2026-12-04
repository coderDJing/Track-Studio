<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { roundSampleSec, sampleFades, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ clip: MixtapeSampleClip; duration: number; busy: boolean }>()
const emit = defineEmits<{ change: [clip: MixtapeSampleClip] }>()
type Edge = 'fadeInSec' | 'fadeOutSec'
const { t } = useI18n(),
  root = ref<HTMLElement>()
const draft = ref<{ edge: Edge; value: number }>()
const fades = computed(() =>
  sampleFades(
    draft.value ? { ...props.clip, [draft.value.edge]: draft.value.value } : props.clip,
    props.duration
  )
)
const fraction = (edge: Edge) => (props.duration > 0 ? fades.value[edge] / props.duration : 0)
function clamp(edge: Edge, value: number) {
  const other = edge === 'fadeInSec' ? 'fadeOutSec' : 'fadeInSec'
  return roundSampleSec(Math.max(0, Math.min(props.duration - fades.value[other], value)))
}
let drag: { id: number; x: number; px: number; edge: Edge; initial: number } | undefined
function begin(edge: Edge, event: PointerEvent) {
  if (props.busy || drag || event.button !== 0 || !event.isPrimary || !root.value?.clientWidth)
    return
  drag = {
    id: event.pointerId,
    x: event.clientX,
    px: root.value.clientWidth / props.duration,
    edge,
    initial: fades.value[edge]
  }
  const el = event.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const delta = ((event.clientX - drag.x) / drag.px) * (drag.edge === 'fadeInSec' ? 1 : -1)
  draft.value = { edge: drag.edge, value: clamp(drag.edge, drag.initial + delta) }
}
function cancel() {
  drag = undefined
  draft.value = undefined
}
function end(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  move(event)
  const edit = draft.value
  cancel()
  if (edit && edit.value !== fades.value[edit.edge])
    emit('change', { ...props.clip, [edit.edge]: edit.value })
}
function key(edge: Edge, event: KeyboardEvent) {
  if (event.key === 'Escape') {
    cancel()
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key) || props.busy) return
  event.preventDefault()
  event.stopPropagation()
  const delta =
    (event.key === 'ArrowRight' ? 1 : -1) *
    (edge === 'fadeInSec' ? 1 : -1) *
    (event.shiftKey ? 0.01 : 0.1)
  emit('change', {
    ...props.clip,
    [edge]: event.key === 'Home' ? 0 : clamp(edge, fades.value[edge] + delta)
  })
}
watch(() => [props.duration, props.clip], cancel)
</script>
<template>
  <div ref="root" class="sample-fades">
    <svg
      v-if="fraction('fadeInSec') || fraction('fadeOutSec')"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path v-if="fraction('fadeInSec')" :d="`M0,100 L${fraction('fadeInSec') * 100},0 H0Z`" />
      <path
        v-if="fraction('fadeOutSec')"
        :d="`M100,100 L${100 - fraction('fadeOutSec') * 100},0 H100Z`"
      />
    </svg>
    <bubbleBoxTrigger
      v-for="edge in ['fadeInSec', 'fadeOutSec'] as const"
      :key="edge"
      tag="button"
      type="button"
      class="sample-fade-handle"
      :class="edge"
      :style="
        edge === 'fadeInSec'
          ? { left: `clamp(0px,calc(${fraction(edge) * 100}% - 5px),calc(100% - 10px))` }
          : { right: `clamp(0px,calc(${fraction(edge) * 100}% - 5px),calc(100% - 10px))` }
      "
      role="slider"
      :aria-label="t('mixtape.' + edge)"
      :aria-valuenow="fades[edge]"
      :aria-valuemin="0"
      :aria-valuemax="duration - fades[edge === 'fadeInSec' ? 'fadeOutSec' : 'fadeInSec']"
      :aria-valuetext="t('mixtape.fadeTime', { sec: fades[edge].toFixed(2) })"
      :title="t('mixtape.' + edge) + ' · ' + t('mixtape.fadeTime', { sec: fades[edge].toFixed(2) })"
      :disabled="busy"
      @pointerdown.stop.prevent="begin(edge, $event)"
      @pointermove="move"
      @pointerup="end"
      @lostpointercapture="cancel"
      @pointercancel="cancel"
      @keydown="key(edge, $event)"
    >
    </bubbleBoxTrigger>
  </div>
</template>
<style scoped>
.sample-fades {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.sample-fades svg {
  height: 100%;
  width: 100%;
  fill: color-mix(in srgb, var(--bg) 55%, transparent);
  stroke: currentColor;
  stroke-opacity: 0.68;
}
.sample-fades path {
  vector-effect: non-scaling-stroke;
  stroke-width: 1;
}
.sample-fades .sample-fade-handle {
  position: absolute;
  top: 0;
  width: 11px;
  height: 11px;
  pointer-events: none;
  opacity: 0;
  border: none;
  background: transparent;
  padding: 0;
  cursor: ew-resize;
}
.sample-fade-handle::before {
  content: '';
  position: absolute;
  top: 2px;
  left: 3px;
  width: 5px;
  height: 5px;
  border-radius: 1px;
  background: currentColor;
  box-shadow: 0 0 0 1px var(--bg);
}
.sample-fades .sample-fade-handle:focus-visible {
  opacity: 1;
  pointer-events: auto;
}
</style>
