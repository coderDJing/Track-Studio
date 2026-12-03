<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import type { PlaybackRangePercentRange } from '@shared/playbackRange'

interface Props {
  modelValueStart: number
  modelValueEnd: number
  containerWidth: number
  enablePlaybackRange: boolean
  waveformShow: boolean
  locked?: boolean
  lockedRanges?: PlaybackRangePercentRange[]
  dragTarget?: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'update:modelValueStart', value: number, target?: string): void
  (e: 'update:modelValueEnd', value: number, target?: string): void
  (e: 'dragEnd', target?: string, changed?: boolean): void
}>()

type Handle = 'start' | 'end'
const drag = shallowRef<{
  handle: Handle
  element: HTMLElement
  pointerId: number
  startX: number
  startPercent: number
  lastPercent: number
  target?: string
} | null>(null)

const canDrag = computed(
  () => props.enablePlaybackRange && props.waveformShow && !props.locked && props.containerWidth > 0
)
const startHandleLeftPercent = computed(() => props.modelValueStart)
const endHandleLeftPercent = computed(() => props.modelValueEnd)
const normalizePercent = (value: unknown) => {
  const percent = Number(value)
  return Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 100) : 0
}
const lockedDisplayRanges = computed(() => {
  if (!props.locked) return []
  return (props.lockedRanges || [])
    .map((range) => {
      const startPercent = normalizePercent(range.startPercent)
      const endPercent = normalizePercent(range.endPercent)
      return {
        startPercent: Math.min(startPercent, endPercent),
        endPercent: Math.max(startPercent, endPercent)
      }
    })
    .filter((range) => range.endPercent > range.startPercent)
})
const useLockedDisplayRanges = computed(() => props.locked && lockedDisplayRanges.value.length > 0)

const endDrag = () => {
  const current = drag.value
  if (!current) return
  drag.value = null
  window.removeEventListener('blur', endDrag)
  if (current.element.hasPointerCapture(current.pointerId)) {
    current.element.releasePointerCapture(current.pointerId)
  }
  const changed = current.lastPercent !== current.startPercent
  if (current.target === props.dragTarget && (current.target !== undefined || changed))
    emit('dragEnd', current.target, changed)
}

const handlePointerDown = (event: PointerEvent, handle: Handle) => {
  if (!canDrag.value || drag.value || !event.isPrimary || event.button !== 0) return
  const element = event.currentTarget
  if (!(element instanceof HTMLElement)) return
  event.preventDefault()
  element.setPointerCapture(event.pointerId)
  const percent = handle === 'start' ? props.modelValueStart : props.modelValueEnd
  drag.value = {
    handle,
    element,
    pointerId: event.pointerId,
    startX: event.clientX,
    startPercent: percent,
    lastPercent: percent,
    target: props.dragTarget
  }
  window.addEventListener('blur', endDrag)
}

const handlePointerMove = (event: PointerEvent) => {
  const current = drag.value
  if (!current || event.pointerId !== current.pointerId) return
  if (!(event.buttons & 1) || !canDrag.value) {
    endDrag()
    return
  }
  const delta = ((event.clientX - current.startX) / props.containerWidth) * 100
  const limit = current.handle === 'start' ? props.modelValueEnd - 0.1 : props.modelValueStart + 0.1
  const target = current.startPercent + delta
  const percent = normalizePercent(
    current.handle === 'start' ? Math.min(target, limit) : Math.max(target, limit)
  )
  if (percent === current.lastPercent) return
  current.lastPercent = percent
  if (current.handle === 'start') emit('update:modelValueStart', percent, current.target)
  else emit('update:modelValueEnd', percent, current.target)
}

const handlePointerEnd = (event: PointerEvent) => {
  if (drag.value?.pointerId === event.pointerId) endDrag()
}

watch(canDrag, (enabled) => {
  if (!enabled) endDrag()
})
watch(() => props.dragTarget, endDrag, { flush: 'sync' })
onBeforeUnmount(endDrag)
</script>

<template>
  <template v-if="useLockedDisplayRanges">
    <template
      v-for="(range, index) in lockedDisplayRanges"
      :key="`${range.startPercent}-${range.endPercent}-${index}`"
    >
      <div
        v-show="waveformShow && enablePlaybackRange"
        class="manual-handle start-handle is-locked"
        :style="{ left: range.startPercent + '%' }"
        aria-disabled="true"
      >
        <span class="handle-line"></span>
      </div>
      <div
        v-show="waveformShow && enablePlaybackRange"
        class="manual-handle end-handle is-locked"
        :style="{ left: range.endPercent + '%' }"
        aria-disabled="true"
      >
        <span class="handle-line"></span>
      </div>
    </template>
  </template>
  <template v-else>
    <div
      v-show="waveformShow && enablePlaybackRange"
      class="manual-handle start-handle"
      :class="{ dragging: drag?.handle === 'start', 'is-locked': locked }"
      :style="{ left: startHandleLeftPercent + '%' }"
      :aria-disabled="locked"
      @pointerdown.stop="handlePointerDown($event, 'start')"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerEnd"
      @pointercancel="handlePointerEnd"
      @lostpointercapture="handlePointerEnd"
    >
      <span class="handle-line"></span>
    </div>
    <div
      v-show="waveformShow && enablePlaybackRange"
      class="manual-handle end-handle"
      :class="{ dragging: drag?.handle === 'end', 'is-locked': locked }"
      :style="{ left: endHandleLeftPercent + '%' }"
      :aria-disabled="locked"
      @pointerdown.stop="handlePointerDown($event, 'end')"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerEnd"
      @pointercancel="handlePointerEnd"
      @lostpointercapture="handlePointerEnd"
    >
      <span class="handle-line"></span>
    </div>
  </template>
</template>

<style scoped>
.manual-handle {
  --range-handle-outline: rgba(0, 0, 0, 0.68);
  position: absolute;
  top: 0;
  bottom: 0;
  width: 20px;
  transform: translateX(-50%);
  cursor: ew-resize;
  touch-action: none;
  z-index: 12;
  transition: opacity 0.15s ease;
}

.handle-line {
  position: absolute;
  left: 50%;
  top: 0;
  bottom: 0;
  width: 2px;
  background: currentColor;
  border-radius: 0;
  opacity: 1;
  transform: translateX(-50%);
  box-shadow: 0 0 0 1px var(--range-handle-outline);
  pointer-events: none;
  transition:
    opacity 0.15s ease,
    width 0.15s ease;
}

.start-handle {
  color: #ffb020;
}

.end-handle {
  color: #7c7aff;
}

.manual-handle:hover .handle-line,
.manual-handle.dragging .handle-line {
  width: 3px;
  opacity: 1;
}

.manual-handle.is-locked {
  cursor: default;
  pointer-events: none;
}

.manual-handle.is-locked:hover .handle-line {
  width: 2px;
}

:global(.theme-light) .manual-handle {
  --range-handle-outline: rgba(255, 255, 255, 0.82);
}

:global(.theme-dark) .manual-handle {
  --range-handle-outline: rgba(0, 0, 0, 0.78);
}
</style>
