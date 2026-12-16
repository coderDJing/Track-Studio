<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { mixtapeEnvelopeBendThrough } from '@shared/mixtapeEnvelopeBend'
import {
  sampleFadeLevel,
  roundSampleSec,
  sampleFades,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  clip: MixtapeSampleClip
  duration: number
  busy: boolean
  pxPerSec: number
}>()
const emit = defineEmits<{ change: [clip: MixtapeSampleClip] }>()
type Edge = 'fadeInSec' | 'fadeOutSec'
const { t } = useI18n(),
  root = ref<HTMLElement>()
const edges = ['fadeInSec', 'fadeOutSec'] as const
const bendKey = (edge: Edge) => (edge === 'fadeInSec' ? 'fadeInBend' : 'fadeOutBend')
const shape = ref<{ id: number; edge: Edge; startY: number; initial: number; bend: number }>()
const draft = ref<{ edge: Edge; value: number }>()
const flash = ref<{ edge: Edge; kind: 'fade' | 'bend'; text: string } | null>(null)
let flashTimer: number | undefined
onBeforeUnmount(() => {
  window.clearTimeout(flashTimer)
})
function showFlash(edge: Edge, kind: 'fade' | 'bend', text: string) {
  flash.value = { edge, kind, text }
  window.clearTimeout(flashTimer)
  flashTimer = window.setTimeout(() => {
    flash.value = null
  }, 900)
}
const fades = computed(() =>
  sampleFades(
    draft.value ? { ...props.clip, [draft.value.edge]: draft.value.value } : props.clip,
    props.duration
  )
)
const fraction = (edge: Edge) => (props.duration > 0 ? fades.value[edge] / props.duration : 0)
function bend(edge: Edge) {
  return shape.value?.edge === edge ? shape.value.bend : (fades.value[bendKey(edge)] ?? 0)
}
function fadePath(edge: Edge) {
  const incoming = edge === 'fadeInSec'
  const start = incoming ? 0 : 100
  const span = (incoming ? 1 : -1) * fraction(edge) * 100
  const segments = bend(edge) ? 32 : 1
  let path = 'M' + start + ',100'
  for (let i = 1; i <= segments; i++) {
    const t = i / segments
    path += 'L' + (start + span * t) + ',' + (100 - 100 * sampleFadeLevel(t, bend(edge)))
  }
  return path + 'H' + start + 'Z'
}
const handles = computed(() => edges.filter((edge) => fades.value[edge] * props.pxPerSec > 36))
function bendStyle(edge: Edge) {
  const x = fraction(edge) * 50
  return {
    left: (edge === 'fadeInSec' ? x : 100 - x) + '%',
    top: 'clamp(5px,' + (100 - 100 * sampleFadeLevel(0.5, bend(edge))) + '%,calc(100% - 5px))'
  }
}
function startShape(edge: Edge, e: PointerEvent) {
  if (props.busy || drag || shape.value || !e.isPrimary || e.button !== 0) return
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(e.pointerId)
  shape.value = {
    id: e.pointerId,
    edge,
    startY: e.clientY,
    initial: sampleFadeLevel(0.5, bend(edge)),
    bend: bend(edge)
  }
}
function moveShape(e: PointerEvent) {
  const s = shape.value
  if (!s || s.id !== e.pointerId) return
  const level = s.initial + (s.startY - e.clientY) / (e.shiftKey ? 144 : 36)
  s.bend = mixtapeEnvelopeBendThrough(0, 1, level)
}
function saveShape(edge: Edge, value: number) {
  if (props.busy) return
  const next = Math.max(-1, Math.min(1, Number(value.toFixed(6))))
  if (next === (props.clip[bendKey(edge)] ?? 0)) return
  emit('change', { ...props.clip, [bendKey(edge)]: next })
}
function endShape(e: PointerEvent) {
  const s = shape.value
  if (!s || s.id !== e.pointerId) return
  moveShape(e)
  shape.value = undefined
  saveShape(s.edge, s.bend)
}
function stepHandleFocus(e: KeyboardEvent) {
  if (
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    (e.code !== 'BracketLeft' && e.code !== 'BracketRight' && e.key !== '[' && e.key !== ']')
  )
    return false
  const list = [
    ...(root.value?.querySelectorAll<HTMLButtonElement>('button.sample-fade-handle:enabled') ?? [])
  ]
  const idx = list.indexOf(e.currentTarget as HTMLButtonElement)
  if (idx < 0 || list.length < 2) return false
  const next = list[idx + (e.code === 'BracketRight' || e.key === ']' ? 1 : -1)]
  if (!next) return false
  e.preventDefault()
  e.stopPropagation()
  next.focus({ preventScroll: true })
  return true
}
function shapeKey(edge: Edge, e: KeyboardEvent) {
  if (e.key === 'Escape') {
    cancel()
    return
  }
  if (stepHandleFocus(e)) return
  const isReset =
    e.key === 'Home' ||
    (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === '0' || e.code === 'KeyR'))
  const isPage = e.key === 'PageUp' || e.key === 'PageDown'
  if (!isReset && !isPage && !['ArrowDown', 'ArrowUp'].includes(e.key)) return
  e.preventDefault()
  e.stopPropagation()
  const dir = e.key === 'ArrowUp' || e.key === 'PageUp' ? 1 : -1
  const step = isPage ? 0.25 : e.shiftKey ? 0.01 : 0.1
  const nextVal = isReset ? 0 : Math.max(-1, Math.min(1, bend(edge) + dir * step))
  saveShape(edge, nextVal)
  showFlash(edge, 'bend', `${nextVal > 0 ? '+' : ''}${Math.round(nextVal * 100)}%`)
}
function wheelBend(edge: Edge, e: WheelEvent) {
  if (props.busy || drag || shape.value || !e.deltaY) return
  const step = e.shiftKey ? 0.02 : 0.1
  const nextVal = Math.max(-1, Math.min(1, bend(edge) + (e.deltaY < 0 ? step : -step)))
  saveShape(edge, nextVal)
  showFlash(edge, 'bend', `${nextVal > 0 ? '+' : ''}${Math.round(nextVal * 100)}%`)
}
function wheelFade(edge: Edge, e: WheelEvent) {
  if (props.busy || drag || shape.value || !e.deltaY) return
  const step = e.shiftKey ? 0.01 : 0.1
  const next = clamp(edge, fades.value[edge] + (e.deltaY < 0 ? step : -step))
  if (next !== fades.value[edge]) {
    emit('change', { ...props.clip, [edge]: next })
    showFlash(edge, 'fade', t('mixtape.fadeTime', { sec: next.toFixed(2) }))
  }
}
function clamp(edge: Edge, value: number) {
  const other = edge === 'fadeInSec' ? 'fadeOutSec' : 'fadeInSec'
  return roundSampleSec(Math.max(0, Math.min(props.duration - fades.value[other], value)))
}
let drag: { id: number; x: number; px: number; edge: Edge; initial: number } | undefined
function begin(edge: Edge, event: PointerEvent) {
  if (
    props.busy ||
    drag ||
    shape.value ||
    event.button !== 0 ||
    !event.isPrimary ||
    !root.value?.clientWidth
  )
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
  window.clearTimeout(flashTimer)
  flash.value = null
  shape.value = undefined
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
function resetFade(edge: Edge) {
  if (props.busy || fades.value[edge] === 0) return
  cancel()
  emit('change', { ...props.clip, [edge]: 0 })
}
function key(edge: Edge, event: KeyboardEvent) {
  if (event.key === 'Escape') {
    cancel()
    return
  }
  if (stepHandleFocus(event)) return
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !props.busy) {
    event.preventDefault()
    event.stopPropagation()
    const nextBend = Math.max(
      -1,
      Math.min(1, bend(edge) + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 0.01 : 0.1))
    )
    saveShape(edge, nextBend)
    showFlash(edge, 'bend', `${nextBend > 0 ? '+' : ''}${Math.round(nextBend * 100)}%`)
    return
  }
  const isReset =
    event.key === 'Home' ||
    (!event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      (event.key === '0' || event.code === 'KeyR'))
  const isPage = event.key === 'PageUp' || event.key === 'PageDown'
  if ((!isReset && !isPage && !['ArrowLeft', 'ArrowRight'].includes(event.key)) || props.busy)
    return
  event.preventDefault()
  event.stopPropagation()
  const stepSec = isPage ? 0.25 : event.shiftKey ? 0.01 : 0.1
  const delta = isPage
    ? (event.key === 'PageUp' ? 1 : -1) * stepSec
    : (event.key === 'ArrowRight' ? 1 : -1) * (edge === 'fadeInSec' ? 1 : -1) * stepSec
  const nextSec = isReset ? 0 : clamp(edge, fades.value[edge] + delta)
  emit('change', {
    ...props.clip,
    [edge]: nextSec
  })
  showFlash(edge, 'fade', t('mixtape.fadeTime', { sec: nextSec.toFixed(2) }))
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
      <path v-if="fraction('fadeInSec')" :d="fadePath('fadeInSec')" />
      <path v-if="fraction('fadeOutSec')" :d="fadePath('fadeOutSec')" />
    </svg>
    <bubbleBoxTrigger
      v-for="edge in handles"
      :key="bendKey(edge)"
      tag="button"
      type="button"
      wrapper-tag="span"
      class="sample-fade-handle sample-fade-bend"
      :class="bendKey(edge)"
      :style="bendStyle(edge)"
      role="slider"
      aria-orientation="vertical"
      :aria-label="t('mixtape.studio.' + bendKey(edge))"
      :aria-valuenow="Math.round(bend(edge) * 100)"
      :aria-valuemin="-100"
      :aria-valuemax="100"
      :title="
        shape ? '' : t('mixtape.studio.' + bendKey(edge)) + ' · ' + t('mixtape.studio.bendGesture')
      "
      :disabled="busy"
      @pointerdown.stop.prevent="startShape(edge, $event)"
      @pointermove="moveShape"
      @pointerup="endShape"
      @lostpointercapture="cancel"
      @pointercancel="cancel"
      @keydown="shapeKey(edge, $event)"
      @wheel.stop.prevent="wheelBend(edge, $event)"
      @dblclick.stop="saveShape(edge, 0)"
    />
    <bubbleBoxTrigger
      v-for="edge in edges"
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
      @dblclick.stop="resetFade(edge)"
      @wheel.stop.prevent="wheelFade(edge, $event)"
      @keydown="key(edge, $event)"
    >
    </bubbleBoxTrigger>
    <output
      v-if="draft"
      class="sample-fade-readout"
      :class="draft.edge"
      :style="
        draft.edge === 'fadeInSec'
          ? { left: `clamp(2px,calc(${fraction(draft.edge) * 100}% + 6px),calc(100% - 42px))` }
          : { right: `clamp(2px,calc(${fraction(draft.edge) * 100}% + 6px),calc(100% - 42px))` }
      "
    >
      {{ t('mixtape.fadeTime', { sec: draft.value.toFixed(2) }) }}
    </output>
    <output
      v-else-if="shape"
      class="sample-fade-readout"
      :class="shape.edge"
      :style="
        shape.edge === 'fadeInSec'
          ? { left: `clamp(2px,calc(${fraction(shape.edge) * 50}% + 8px),calc(100% - 36px))` }
          : { right: `clamp(2px,calc(${fraction(shape.edge) * 50}% + 8px),calc(100% - 36px))` }
      "
    >
      {{ `${shape.bend > 0 ? '+' : ''}${Math.round(shape.bend * 100)}%` }}
    </output>
    <output
      v-else-if="flash"
      class="sample-fade-readout"
      :class="flash.edge"
      :style="
        flash.edge === 'fadeInSec'
          ? {
              left: `clamp(2px,calc(${fraction(flash.edge) * (flash.kind === 'bend' ? 50 : 100)}% + 6px),calc(100% - 42px))`
            }
          : {
              right: `clamp(2px,calc(${fraction(flash.edge) * (flash.kind === 'bend' ? 50 : 100)}% + 6px),calc(100% - 42px))`
            }
      "
    >
      {{ flash.text }}
    </output>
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
.sample-fades .sample-fade-bend {
  z-index: 4;
  transform: translate(-50%, -50%);
  cursor: ns-resize;
}
.sample-fades .sample-fade-bend::before {
  border-radius: 50%;
  width: 7px;
  height: 7px;
  left: 2px;
  background: var(--accent-text);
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
.sample-fade-readout {
  position: absolute;
  top: 2px;
  z-index: 6;
  padding: 1px 4px;
  border-radius: 2px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 9px;
  line-height: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
</style>
