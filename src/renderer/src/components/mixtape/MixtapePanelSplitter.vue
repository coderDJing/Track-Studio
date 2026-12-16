<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { studioMinimumTimelineHeight } from '../../composables/mixtape/studioTimelineGeometry'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{ controls: string; full?: boolean }>()
const height = defineModel<number | null>({ required: true })
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const storageKey = computed(() => `frkb_mixtape_panel_height_v1_${props.controls}`)
function readStoredHeight(): number | null {
  try {
    const raw = localStorage.getItem(storageKey.value)
    if (!raw) return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= 84 ? Math.round(parsed) : null
  } catch {
    return null
  }
}
function writeStoredHeight(value: number | null) {
  try {
    if (value === null) localStorage.removeItem(storageKey.value)
    else localStorage.setItem(storageKey.value, String(Math.round(value)))
  } catch {}
}
function resetHeight() {
  height.value = null
  writeStoredHeight(null)
}
watch(height, (next) => {
  if (!dragging.value) writeStoredHeight(next)
})
const wrapper = ref<HTMLElement>()
const actual = ref(0)
const maximum = ref(0)
const minimum = computed(() =>
  Math.min(maximum.value, props.controls === 'mixtape-order' ? 160 : 84)
)
const clamp = (value: number) => Math.max(minimum.value, Math.min(maximum.value, Math.round(value)))
const panelStyle = computed(() => {
  if (height.value === null || !maximum.value) return undefined
  const px = clamp(height.value) + 'px'
  return { height: px, maxHeight: px, boxSizing: 'border-box' as const }
})
let observer: ResizeObserver | undefined
let drag: { pointer: number; y: number; height: number } | null = null
const dragging = ref(false)
let panel: HTMLElement | null
let timeline: HTMLElement | null | undefined
function measure() {
  if (!panel || !timeline) return
  actual.value = panel.offsetHeight
  const available = actual.value + timeline.offsetHeight
  const maximumShare = Math.floor(available * 0.7)
  maximum.value =
    props.controls === 'mixtape-studio-panel'
      ? Math.min(maximumShare, Math.max(84, available - studioMinimumTimelineHeight))
      : maximumShare
}
onMounted(() => {
  if (height.value === null) {
    const stored = readStoredHeight()
    if (stored !== null) height.value = stored
  }
  panel = document.getElementById(props.controls)
  timeline = wrapper.value?.parentElement?.querySelector<HTMLElement>('.mixtape-main')
  if (!panel || !timeline) return
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(panel)
  observer.observe(timeline)
})
function nudge(px: number) {
  measure()
  height.value = clamp(actual.value + px)
}
function onSplitterWheel(event: WheelEvent) {
  if (dragging.value || !event.deltaY) return
  const step = (event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 64 : 24)
  nudge(step)
}
function onSplitterKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    const sign = event.key === 'ArrowUp' ? 1 : -1
    nudge(sign * (event.shiftKey ? 64 : 24))
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    nudge(event.key === 'PageUp' ? 96 : -96)
  } else if (
    event.key === 'Home' ||
    (!event.shiftKey && !event.repeat && (event.key === '0' || event.code === 'KeyR'))
  ) {
    event.preventDefault()
    resetHeight()
  } else if (event.key === 'End') {
    event.preventDefault()
    measure()
    if (maximum.value) height.value = maximum.value
  } else if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    measure()
    if (height.value !== null && maximum.value && Math.abs(height.value - maximum.value) < 4)
      resetHeight()
    else if (maximum.value) height.value = maximum.value
  }
}
onBeforeUnmount(() => observer?.disconnect())
function begin(event: PointerEvent) {
  measure()
  if (!event.isPrimary || event.button !== 0 || !maximum.value) return
  const target = event.currentTarget as HTMLElement
  target.focus({ preventScroll: true })
  target.setPointerCapture(event.pointerId)
  drag = { pointer: event.pointerId, y: event.clientY, height: actual.value }
  dragging.value = true
}
function move(event: PointerEvent) {
  if (drag?.pointer === event.pointerId) height.value = clamp(drag.height + drag.y - event.clientY)
}
function end(event: PointerEvent) {
  if (drag?.pointer !== event.pointerId) return
  drag = null
  dragging.value = false
  writeStoredHeight(height.value)
}
</script>
<template>
  <div ref="wrapper" class="resizable-drawer" :class="{ 'is-full': full }">
    <BubbleBoxTrigger
      v-if="!full"
      tag="div"
      class="splitter"
      :class="{ 'is-dragging': dragging }"
      role="separator"
      tabindex="0"
      aria-orientation="horizontal"
      :aria-controls="controls"
      :aria-label="t('mixtape.arrangePanelHeight')"
      :title="dragging ? '' : t('mixtape.arrangePanelResizeHint')"
      :aria-valuemin="Math.min(actual, minimum)"
      :aria-valuemax="Math.max(actual, maximum)"
      :aria-valuenow="actual"
      @pointerdown.prevent="begin"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="end"
      @lostpointercapture="end"
      @dblclick.stop.prevent="resetHeight"
      @wheel.prevent="onSplitterWheel"
      @keydown.stop="onSplitterKeydown"
    ></BubbleBoxTrigger>
    <slot :panel-style="panelStyle"></slot>
  </div>
</template>
<style scoped>
.resizable-drawer {
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  min-height: 0;
}
.resizable-drawer.is-full {
  order: -1;
  flex: 1 1 0;
}
.splitter {
  position: relative;
  height: 6px;
  flex: none;
  cursor: ns-resize;
  touch-action: none;
  background: var(--bg-elev);
  outline: none;
}
.splitter::before {
  content: '';
  position: absolute;
  top: 2px;
  left: calc(50% - 14px);
  width: 28px;
  height: 2px;
  border-radius: 2px;
  background: var(--border);
}
.splitter:hover::before,
.splitter:focus-visible::before,
.splitter.is-dragging::before {
  background: var(--accent);
}
.splitter:focus-visible {
  box-shadow: inset 0 0 0 1px var(--accent);
}
</style>
