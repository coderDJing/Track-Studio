<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { bassSwitchTime, lastBackingSwapBeat, type BackingSwap } from '@shared/mixtapeBackingSwap'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{ swap: BackingSwap; start: number; end: number; busy: boolean }>()
const emit = defineEmits<{ change: [beat: number] }>()
const { t } = useI18n()
const draft = ref<number>()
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
const root = ref<HTMLElement>()
const beat = computed(() => draft.value ?? props.swap.beat)
const band = computed(() => {
  const times = props.swap.beats
  const left = Math.max(props.start, times[beat.value])
  const right = Math.min(props.end, times[Math.min(times.length - 1, beat.value + 4)])
  if (right <= left) return
  const scale = 100 / (props.end - props.start)
  const cut = props.swap.bass ? bassSwitchTime(times, beat.value) : undefined
  return {
    left: (left - props.start) * scale + '%',
    width: (right - left) * scale + '%',
    '--bass-cut':
      cut !== undefined && cut >= left && cut <= right
        ? ((cut - left) / (right - left)) * 100 + '%'
        : undefined
  }
})
const position = computed(() =>
  t('mixtape.libraryFit.swapPosition', {
    bar: 1 + Math.floor(beat.value / 4),
    beat: 1 + (beat.value % 4)
  })
)
let drag:
  { id: number; x: number; secondsPerPixel: number; onset: number; el: HTMLElement } | undefined
function begin(event: PointerEvent) {
  if (props.busy || drag || event.button || !event.isPrimary || !root.value?.clientWidth) return
  const el = event.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(event.pointerId)
  drag = {
    id: event.pointerId,
    x: event.clientX,
    secondsPerPixel: (props.end - props.start) / root.value.clientWidth,
    onset: props.swap.beats[beat.value],
    el
  }
}
function move(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const target = drag.onset + (event.clientX - drag.x) * drag.secondsPerPixel
  const beats = props.swap.beats
  let nearest = 0
  while (
    nearest < lastBackingSwapBeat(beats) &&
    target >= (beats[nearest] + beats[nearest + 1]) / 2
  )
    nearest++
  draft.value = nearest
}
function cancel() {
  const active = drag
  draft.value = undefined
  drag = undefined
  if (active?.el.hasPointerCapture(active.id)) active.el.releasePointerCapture(active.id)
}
function finish(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  move(event)
  const selected = beat.value
  cancel()
  if (!props.busy && selected !== props.swap.beat) emit('change', selected)
}
function step(offset: number) {
  const next = Math.max(0, Math.min(lastBackingSwapBeat(props.swap.beats), beat.value + offset))
  if (!props.busy && next !== beat.value) {
    triggerFlash()
    emit('change', next)
  }
}
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && drag) {
    event.preventDefault()
    event.stopPropagation()
    cancel()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (
    event.key === 'Home' ||
    (!event.shiftKey && (event.key === '0' || (!event.repeat && event.code === 'KeyR')))
  ) {
    event.preventDefault()
    event.stopPropagation()
    if (!props.busy && beat.value !== 0) {
      triggerFlash()
      emit('change', 0)
    }
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    const last = lastBackingSwapBeat(props.swap.beats)
    if (!props.busy && beat.value !== last) {
      triggerFlash()
      emit('change', last)
    }
    return
  }
  const right =
    event.key === 'ArrowRight' ||
    event.key === 'PageUp' ||
    event.code === 'BracketRight' ||
    event.key === ']'
  const left =
    event.key === 'ArrowLeft' ||
    event.key === 'PageDown' ||
    event.code === 'BracketLeft' ||
    event.key === '['
  if (!left && !right) return
  event.preventDefault()
  event.stopPropagation()
  const coarse = event.shiftKey || event.key === 'PageUp' || event.key === 'PageDown'
  step((right ? 1 : -1) * (coarse ? 4 : 1))
}
function wheelStep(event: WheelEvent) {
  if (props.busy || drag || !event.deltaY) return
  step((event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 4 : 1))
}
function resetToStart() {
  if (!props.busy && !drag && beat.value !== 0) emit('change', 0)
}
</script>
<template>
  <div ref="root" class="swap-band">
    <bubbleBoxTrigger
      v-if="band"
      tag="button"
      type="button"
      class="swap-band__handle"
      :style="band"
      :class="{ 'has-bass-cut': band['--bass-cut'] !== undefined }"
      :title="t('mixtape.libraryFit.swap') + ' · ' + position"
      :aria-label="t('mixtape.libraryFit.swap')"
      role="slider"
      :aria-valuemin="0"
      :aria-valuemax="lastBackingSwapBeat(swap.beats)"
      :aria-valuenow="beat"
      :aria-valuetext="position"
      :aria-disabled="busy"
      @pointerdown.stop.prevent="begin"
      @pointermove="move"
      @pointerup.stop="finish"
      @pointercancel="cancel"
      @lostpointercapture="cancel"
      @wheel.stop.prevent="wheelStep"
      @dblclick.stop.prevent="resetToStart"
      @keydown="handleKeydown"
    />
    <output
      v-if="(draft !== undefined || stepFlash) && band"
      class="swap-band__readout"
      :style="{ left: band.left }"
    >
      {{ position }}
    </output>
  </div>
</template>
<style scoped>
.swap-band {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.swap-band__readout {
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
.swap-band__handle {
  position: absolute;
  inset-block-end: 2px;
  height: 12px;
  min-width: 5px;
  pointer-events: auto;
  cursor: ew-resize;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text);
  touch-action: none;
}
.swap-band__handle::after {
  content: '';
  position: absolute;
  inset: 3px 0;
  border: 1.5px solid currentColor;
  border-top: 0;
  border-radius: 0 0 2px 2px;
}
.swap-band__handle.has-bass-cut::before {
  content: '';
  position: absolute;
  left: var(--bass-cut);
  bottom: 3px;
  height: 4px;
  border-left: 1.5px solid currentColor;
}
.swap-band__handle:focus-visible {
  outline: 1px solid var(--accent);
}
</style>
