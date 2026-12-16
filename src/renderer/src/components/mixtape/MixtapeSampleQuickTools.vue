<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import {
  SAMPLE_GAIN_MIN_DB,
  SAMPLE_GAIN_MAX_DB,
  type ArrangementChanges,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import {
  canQuantizeSample,
  estimateSampleBpm,
  sampleGrid,
  quantizeSample
} from '../../composables/mixtape/studioSampleQuantize'
import { MAX_SAMPLE_COPIES, sampleRepeatChange } from '../../composables/mixtape/studioSampleRepeat'
const props = defineProps<{
  clip: MixtapeSampleClip
  length: number
  lane: number
  pxPerSec: number
  sourceStart?: number
  busy: boolean
  commit: (change: ArrangementChanges) => Promise<boolean>
}>()
const emit = defineEmits<{ gain: [clip: MixtapeSampleClip] }>()
const { t } = useI18n()
type Mode = 'gain' | 'repeat'
const drag = ref<{ id: number; mode: Mode; x: number; y: number; gain: number; copies: number }>()
const level = computed(() => drag.value?.gain ?? props.clip.gainDb)
const quantized = computed(() => !!props.clip.externalSource?.quantizeBpm)
const quantizeTarget = computed(() => {
  const grid = sampleGrid()
  if (!grid || !canQuantizeSample(props.clip)) return
  const bpm = estimateSampleBpm(props.clip, grid)
  return bpm ? quantizeSample(props.clip, bpm, grid) : undefined
})
const quantizeHint = computed(() => {
  if (quantized.value) return t('mixtape.studio.quantizeOff')
  const target = quantizeTarget.value
  if (!target) return t('mixtape.studio.quantizeUnavailable')
  return t('mixtape.studio.quantizeOn', {
    bpm: Number(target.externalSource!.quantizeBpm!.toFixed(2))
  })
})
function toggleQuantize() {
  const clip = quantized.value ? quantizeSample(props.clip, null) : quantizeTarget.value
  if (clip && !props.busy) emit('gain', clip)
}
const size = computed(() => props.pxPerSec * props.length)
const ghost = computed(() => ({
  width: drag.value!.copies * size.value + 'px',
  '--spacing': size.value + 'px'
}))
const gainRing = computed(() => ({
  strokeDasharray:
    ((level.value - SAMPLE_GAIN_MIN_DB) / (SAMPLE_GAIN_MAX_DB - SAMPLE_GAIN_MIN_DB)) * 100 + ' 100'
}))
function begin(e: PointerEvent, mode: Mode) {
  if (props.busy || drag.value || !e.isPrimary || e.button !== 0) return
  const target = e.currentTarget as HTMLElement
  target.focus({ preventScroll: true })
  target.setPointerCapture(e.pointerId)
  drag.value = {
    mode,
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    gain: props.clip.gainDb,
    copies: 0
  }
}
function move(e: PointerEvent) {
  const d = drag.value
  if (!d || d.id !== e.pointerId) return
  if (d.mode === 'gain') {
    const value = props.clip.gainDb + (d.y - e.clientY) * (e.shiftKey ? 0.05 : 0.25)
    d.gain = Math.min(SAMPLE_GAIN_MAX_DB, Math.max(SAMPLE_GAIN_MIN_DB, Number(value.toFixed(1))))
  } else {
    const delta = e.clientX - d.x
    d.copies =
      delta < 5 ? 0 : Math.min(MAX_SAMPLE_COPIES, Math.max(1, Math.round(delta / size.value)))
  }
}
function setGain(value: number) {
  if (props.busy || value === props.clip.gainDb) return
  emit('gain', { ...props.clip, gainDb: value })
}
function repeat(count: number) {
  if (props.busy || !count) return
  const change = sampleRepeatChange(props.clip, props.lane, props.length, props.sourceStart, count)
  if (change.samples.length) void props.commit(change)
}
function finish(e: PointerEvent) {
  const d = drag.value
  if (!d || d.id !== e.pointerId) return
  move(e)
  cancel()
  if (d.mode === 'gain') setGain(d.gain)
  else repeat(d.copies)
}
function cancel() {
  drag.value = undefined
}
function key(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    cancel()
    return
  }
  if (drag.value || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Home' || (!e.shiftKey && (e.key === '0' || e.code === 'KeyR'))) {
    e.preventDefault()
    e.stopPropagation()
    setGain(0)
    return
  }
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'PageUp' && e.key !== 'PageDown')
    return
  e.preventDefault()
  e.stopPropagation()
  const up = e.key === 'ArrowUp' || e.key === 'PageUp'
  const mag = e.key === 'PageUp' || e.key === 'PageDown' ? 3 : e.shiftKey ? 0.1 : 1
  const step = mag * (up ? 1 : -1)
  setGain(
    Math.min(
      SAMPLE_GAIN_MAX_DB,
      Math.max(SAMPLE_GAIN_MIN_DB, Number((level.value + step).toFixed(1)))
    )
  )
}
function handleGainWheel(e: WheelEvent) {
  if (props.busy || drag.value) return
  const dir = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0
  if (!dir) return
  const step = (e.shiftKey ? 0.1 : 1) * dir
  setGain(
    Math.min(
      SAMPLE_GAIN_MAX_DB,
      Math.max(SAMPLE_GAIN_MIN_DB, Number((level.value + step).toFixed(1)))
    )
  )
}
function handleLoopWheel(e: WheelEvent) {
  if (props.busy || drag.value || e.deltaY >= 0) return
  repeat(e.shiftKey ? Math.min(4, MAX_SAMPLE_COPIES) : 1)
}
function handleLoopKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    cancel()
    return
  }
  if (props.busy || drag.value || e.ctrlKey || e.metaKey || e.altKey) return
  if (!e.shiftKey && !e.repeat && e.key >= '1' && e.key <= '4') {
    e.preventDefault()
    e.stopPropagation()
    repeat(Math.min(Number(e.key), MAX_SAMPLE_COPIES))
  } else if (
    e.key === 'ArrowRight' ||
    e.code === 'BracketRight' ||
    e.key === ']' ||
    e.key === '+' ||
    e.key === '='
  ) {
    e.preventDefault()
    e.stopPropagation()
    repeat(e.shiftKey ? Math.min(4, MAX_SAMPLE_COPIES) : 1)
  }
}
function handleQuickRootKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    cancel()
    return
  }
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    (e.key === 'q' || e.key === 'Q') &&
    canQuantizeSample(props.clip) &&
    !props.busy &&
    (quantized.value || !!quantizeTarget.value)
  ) {
    e.preventDefault()
    e.stopPropagation()
    toggleQuantize()
  }
}
watch(() => [props.clip, props.length, props.lane, props.pxPerSec, props.busy], cancel)
</script>
<template>
  <div
    class="sample-quick"
    :class="{ 'is-working': !!drag, 'is-small': size < (canQuantizeSample(clip) ? 110 : 86) }"
    @pointermove.stop="move"
    @pointerup.stop="finish"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
    @keydown="handleQuickRootKey"
    @mousedown.stop
  >
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      class="sample-quick-gain"
      role="slider"
      :aria-valuemin="SAMPLE_GAIN_MIN_DB"
      :aria-valuemax="SAMPLE_GAIN_MAX_DB"
      :aria-valuenow="level"
      :aria-valuetext="level.toFixed(1) + ' dB'"
      :aria-label="t('mixtape.studio.sampleAdjustGain')"
      :disabled="busy"
      :title="drag ? '' : t('mixtape.studio.sampleAdjustGain')"
      @pointerdown.stop.prevent="begin($event, 'gain')"
      @dblclick.stop="setGain(0)"
      @wheel.prevent.stop="handleGainWheel"
      @keydown="key"
    >
      {{ level.toFixed(1) }} dB
      <svg v-if="drag?.mode === 'gain'" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="16" />
        <circle cx="20" cy="20" r="16" pathLength="100" :style="gainRing" />
      </svg>
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="canQuantizeSample(clip)"
      wrapper-tag="span"
      tag="button"
      type="button"
      class="sample-quick-quantize"
      :aria-pressed="quantized"
      :aria-label="quantizeHint"
      :title="quantizeHint"
      :disabled="busy || (!quantized && !quantizeTarget)"
      @click.stop="toggleQuantize"
      >Q</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      class="sample-quick-loop"
      :aria-label="t('mixtape.studio.sampleDragLoop')"
      :disabled="busy"
      :title="drag ? '' : t('mixtape.studio.sampleDragLoop')"
      @pointerdown.stop.prevent="begin($event, 'repeat')"
      @wheel.prevent.stop="handleLoopWheel"
      @keydown="handleLoopKey"
      @click.stop="!$event.detail && repeat(1)"
      @dblclick.stop="repeat(1)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 7a5 5 0 1 0-1 4M9 7h4V3" /></svg>
    </BubbleBoxTrigger>
  </div>
  <div v-if="drag?.copies" class="repeat-preview" :style="ghost" aria-hidden="true">
    <b>+{{ drag.copies }}</b>
  </div>
</template>
<style scoped>
.sample-quick {
  position: absolute;
  left: 9px;
  right: 9px;
  bottom: 0;
  height: 12px;
  display: flex;
  justify-content: space-between;
  gap: 4px;
  align-items: center;
  opacity: 0;
  pointer-events: none;
  color: var(--text);
  z-index: 3;
}
.sample-quick.is-small {
  left: 100%;
  right: auto;
  padding-inline: 2px;
  background: var(--bg-elev);
}

.sample-quick:focus-within,
.sample-quick.is-working {
  opacity: 1;
}

.sample-quick:focus-within > :deep(span),
.sample-quick.is-working > :deep(span) {
  pointer-events: auto;
}
.sample-quick :deep(button) {
  display: flex;
  position: relative;
  align-items: center;
  justify-content: center;
  font: 10px/12px var(--font-mono, monospace);
  color: var(--text);
  border: 0;
  background: var(--bg-elev);
  height: 12px;
  padding: 0 2px;
  border-radius: 2px;
  touch-action: none;
  white-space: nowrap;
  cursor: ns-resize;
}
.sample-quick :deep(button:hover),
.sample-quick :deep(button:focus-visible) {
  background: var(--bg-elev);
  box-shadow: inset 0 0 0 1px var(--accent);
  color: var(--accent-text);
}
.sample-quick :deep(.sample-quick-quantize[aria-pressed='true']) {
  text-decoration: underline;
  color: var(--studio-amber);
  font-weight: bold;
}
.sample-quick :deep(.sample-quick-loop) {
  cursor: ew-resize;
}
.sample-quick-loop svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.55;
}
.sample-quick-gain svg {
  position: absolute;
  bottom: 18px;
  width: 40px;
  height: 40px;
  pointer-events: none;
  transform: rotate(-90deg);
}
circle {
  fill: var(--bg-elev);
  stroke: var(--border);
  stroke-width: 3;
}
circle + circle {
  stroke: var(--accent);
  fill: none;
}
.repeat-preview {
  position: absolute;
  pointer-events: none;
  top: 0;
  bottom: 0;
  left: 100%;
  color: var(--accent);
  box-shadow: inset 0 0 0 1px currentColor;
  background:
    repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px var(--spacing)),
    color-mix(in srgb, var(--accent) 20%, transparent);
}
.repeat-preview b {
  position: absolute;
  right: 0;
  top: 0;
  padding: 2px;
  background: var(--bg-elev);
  font: 11px var(--font-mono, monospace);
}
</style>
