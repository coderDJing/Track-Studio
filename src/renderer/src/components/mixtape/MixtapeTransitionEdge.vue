<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import { buildTrackRuntimeTempoSnapshot } from '../../composables/mixtape/trackRuntimeTempoSnapshot'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { MixtapeTrack } from '../../composables/mixtape/types'

const props = defineProps<{
  row: TransitionDirectoryRow
  edge: 'start' | 'end'
  scale: number
  disabled: boolean
  locked: boolean
  sourceDurationOf: (track: MixtapeTrack) => number
  durationOf: (track: MixtapeTrack) => number
}>()
const emit = defineEmits<{ resize: [bars: number, edge: 'start' | 'end'] }>()
const { t } = useI18n()
const clock = computed(() => transitionMusicalClock(props.row.items[0], props.sourceDurationOf))
const fullOverlap = computed(() => {
  const { items, start, end } = props.row
  return (
    items.length === 2 &&
    Math.abs(start - items[1].startSec) < 0.001 &&
    Math.abs(end - items[0].startSec - props.durationOf(items[0].track)) < 0.001
  )
})
const endBeat = computed(() => clock.value.beatAt(props.row.end))
const length = computed(() => (endBeat.value - clock.value.beatAt(props.row.start)) / 4)
const startBeat = computed(() => clock.value.beatAt(props.row.start))
const maxBars = computed(() => {
  const [outgoing, incoming] = props.row.items
  if (props.edge === 'start')
    return Math.floor((endBeat.value - clock.value.beatAt(outgoing.startSec)) / 4 + 0.0001)
  const naturalEnd =
    outgoing.startSec +
    buildTrackRuntimeTempoSnapshot({
      track: outgoing.track,
      sourceDurationSec: props.sourceDurationOf(outgoing.track)
    }).durationSec
  const limit = Math.min(naturalEnd, incoming.startSec + props.durationOf(incoming.track))
  return Math.floor((clock.value.beatAt(limit) - startBeat.value) / 4 + 0.0001)
})
const preview = ref<number | null>(null)
const flashActive = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function triggerFlash() {
  flashActive.value = true
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    flashActive.value = false
  }, 800)
}
onBeforeUnmount(() => clearTimeout(flashTimer))
const barLabel = computed(() =>
  t('mixtape.transitionSize.bars', { n: preview.value ?? Number(length.value.toFixed(2)) })
)
let gesture: { id: number; x: number; el: HTMLElement } | undefined
const isEnd = computed(() => props.edge === 'end')
const edgeHint = computed(() =>
  isEnd.value ? 'mixtape.studio.resizeEndHandle' : 'mixtape.studio.resizeHandle'
)
const previewStyle = computed(() => {
  const beats = (preview.value ?? 0) * 4
  const offset =
    preview.value === null
      ? 0
      : isEnd.value
        ? (clock.value.timeAt(startBeat.value + beats) - props.row.end) * props.scale
        : (clock.value.timeAt(endBeat.value - beats) - props.row.start) * props.scale
  return { left: isEnd.value ? `calc(100% + ${offset}px)` : offset + 'px' }
})
function cancel() {
  const active = gesture
  gesture = undefined
  preview.value = null
  if (active?.el.hasPointerCapture(active.id)) active.el.releasePointerCapture(active.id)
}
function begin(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || !event.isPrimary) return
  const el = event.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(event.pointerId)
  gesture = { id: event.pointerId, x: event.clientX, el }
}
function update(event: PointerEvent) {
  if (gesture?.id !== event.pointerId) return
  if (Math.abs(event.clientX - gesture.x) < 3) {
    preview.value = null
    return
  }
  const sec = props.row[props.edge] + (event.clientX - gesture.x) / props.scale
  const beats = isEnd.value
    ? clock.value.beatAt(sec) - startBeat.value
    : endBeat.value - clock.value.beatAt(sec)
  const bars = Math.round(beats / 4)
  preview.value = Math.min(maxBars.value, Math.max(1, bars))
}
function finish(event: PointerEvent) {
  if (gesture?.id !== event.pointerId) return
  update(event)
  const bars = preview.value
  cancel()
  if (bars !== null && !props.disabled) emit('resize', bars, props.edge)
}
function step(direction: -1 | 1, count = 1) {
  const base = direction > 0 ? Math.floor(length.value + 0.0001) : Math.ceil(length.value - 0.0001)
  const bars = Math.min(maxBars.value, Math.max(1, base + direction * count))
  if (!props.disabled && Math.abs(bars - length.value) > 0.0001) {
    triggerFlash()
    emit('resize', bars, props.edge)
  }
}
function handleEdgeKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancel()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (
    !event.shiftKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    if (props.disabled) return
    event.preventDefault()
    event.stopPropagation()
    const halve = event.code === 'BracketLeft' || event.key === '['
    const scaled = halve ? Math.round(length.value / 2) : Math.round(Math.max(1, length.value) * 2)
    const bars = Math.min(maxBars.value, Math.max(1, scaled))
    if (Math.abs(bars - length.value) > 0.0001) {
      triggerFlash()
      emit('resize', bars, props.edge)
    }
    return
  }
  if (!event.shiftKey && !event.repeat && ['1', '2', '4', '8'].includes(event.key)) {
    if (props.disabled) return
    const bars = Math.min(maxBars.value, Math.max(1, Number(event.key)))
    if (Math.abs(bars - length.value) > 0.0001) {
      event.preventDefault()
      event.stopPropagation()
      triggerFlash()
      emit('resize', bars, props.edge)
    }
    return
  }
  if (event.key === 'Home' || event.key === 'End') {
    if (props.disabled) return
    const bars = event.key === 'Home' ? 1 : maxBars.value
    if (Math.abs(bars - length.value) > 0.0001) {
      event.preventDefault()
      event.stopPropagation()
      triggerFlash()
      emit('resize', bars, props.edge)
    }
    return
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    event.stopPropagation()
    step(event.key === 'PageUp' ? 1 : -1, 4)
    return
  }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  event.stopPropagation()
  const right = event.key === 'ArrowRight'
  step(right ? (isEnd.value ? 1 : -1) : isEnd.value ? -1 : 1, event.shiftKey ? 4 : 1)
}
function handleEdgeWheel(event: WheelEvent) {
  if (props.disabled || gesture || !event.deltaY) return
  step(event.deltaY < 0 ? 1 : -1, event.shiftKey ? 4 : 1)
}
watch([() => props.row, () => props.scale, () => props.disabled], cancel)
</script>
<template>
  <BubbleBoxTrigger
    v-if="fullOverlap && maxBars >= 1"
    tag="button"
    type="button"
    class="transition-edge"
    :class="{ dragging: preview !== null, 'is-flashing': flashActive }"
    :data-edge="edge"
    :style="previewStyle"
    :aria-label="barLabel + ' · ' + t(edgeHint)"
    :title="t(locked ? 'mixtape.transitionSize.locked' : edgeHint)"
    :aria-disabled="disabled"
    @pointerdown.stop.prevent="begin"
    @pointermove="update"
    @pointerup.stop="finish"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
    @mousedown.stop
    @click.stop
    @dblclick.stop
    @wheel.prevent.stop="handleEdgeWheel"
    @keydown="handleEdgeKeydown"
  >
    <span class="edge-grip" aria-hidden="true"></span>
    <span class="edge-label" aria-hidden="true">{{ barLabel }}</span>
  </BubbleBoxTrigger>
</template>
<style scoped>
.transition-edge {
  position: absolute;
  top: 22%;
  bottom: 22%;
  width: 12px;
  transform: translateX(-50%);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--studio-transition);
  pointer-events: auto;
  touch-action: none;
  cursor: ew-resize;
}
.transition-edge[aria-disabled='true'] {
  cursor: default;
  color: var(--text-secondary);
}
.edge-grip {
  display: inline-block;
  height: 23px;
  width: 6px;
  border-radius: 4px;
  border: 1px solid var(--bg);
  background: currentColor;
}
.transition-edge.dragging::before {
  content: '';
  position: absolute;
  inset: -39% 50%;
  border-left: 2px dashed currentColor;
}
.edge-label {
  display: none;
  position: absolute;
  top: 50%;
  left: 14px;
  transform: translateY(-50%);
  padding: 3px 6px;
  border: 1px solid currentColor;
  border-radius: 3px;
  background: var(--bg-elev);
  font-size: 11px;
  white-space: nowrap;
}
.transition-edge:hover .edge-label,
.transition-edge:focus-visible .edge-label,
.transition-edge.dragging .edge-label,
.transition-edge.is-flashing .edge-label {
  display: block;
}
</style>
