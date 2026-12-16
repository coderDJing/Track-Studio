<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { clampVolumeValue, formatVolumePercent } from '@renderer/utils/windowVolume'

const props = withDefaults(
  defineProps<{
    modelValue: number
    valueText?: string
    label: string
    size?: number
    step?: number
    disabled?: boolean
    shortcut?: string
  }>(),
  {
    size: 28,
    step: 0.05,
    disabled: false,
    shortcut: ''
  }
)

const emit = defineEmits<{
  (event: 'update:modelValue', value: number): void
}>()

const DRAG_DISTANCE = 180
const CLICK_DRAG_THRESHOLD_PX = 3
const FEEDBACK_HOLD_MS = 650
const DOUBLE_CLICK_MUTE_DELAY_MS = 200
const dragStartX = ref(0)
const dragStartY = ref(0)
const dragStartValue = ref(0)
const dragPointer = ref<number | null>(null)
const dragMoved = ref(false)
const lastNonZeroVolume = ref(0.8)
const wheelFeedbackActive = ref(false)
let wheelFeedbackTimer: ReturnType<typeof setTimeout> | null = null
let clickMuteTimer: ReturnType<typeof setTimeout> | null = null
let capturedElement: HTMLElement | null = null
const dragging = computed(() => dragPointer.value !== null)
const activeFeedback = computed(() => dragging.value || wheelFeedbackActive.value)

const clearClickMuteTimer = () => {
  if (clickMuteTimer) {
    clearTimeout(clickMuteTimer)
    clickMuteTimer = null
  }
}

const clearWheelFeedbackTimer = () => {
  if (wheelFeedbackTimer) {
    clearTimeout(wheelFeedbackTimer)
    wheelFeedbackTimer = null
  }
}

const pulseFeedback = () => {
  wheelFeedbackActive.value = true
  clearWheelFeedbackTimer()
  wheelFeedbackTimer = setTimeout(() => {
    wheelFeedbackTimer = null
    wheelFeedbackActive.value = false
  }, FEEDBACK_HOLD_MS)
}

const safeVolume = computed(() => clampVolumeValue(props.modelValue))
const volumePercent = computed(() => Math.round(safeVolume.value * 100))
const volumeLabel = computed(() => props.valueText ?? formatVolumePercent(safeVolume.value))
const dialTitle = computed(() => `${props.label} ${volumeLabel.value}`)
const dialStyle = computed(() => ({
  '--volume-dial-size': `${props.size}px`,
  '--volume-dial-progress': `${safeVolume.value * 360}deg`
}))

const emitVolume = (nextValue: number) => {
  if (props.disabled) return
  const clamped = clampVolumeValue(nextValue)
  if (clamped > 0.001) lastNonZeroVolume.value = clamped
  emit('update:modelValue', clamped)
}

const toggleMute = () => {
  if (props.disabled) return
  if (safeVolume.value > 0.001) {
    lastNonZeroVolume.value = safeVolume.value
    emitVolume(0)
  } else {
    emitVolume(lastNonZeroVolume.value > 0.001 ? lastNonZeroVolume.value : 0.8)
  }
  pulseFeedback()
}

const adjustByStep = (direction: 1 | -1, multiplier = 1) => {
  emitVolume(safeVolume.value + direction * props.step * multiplier)
  pulseFeedback()
}

const updateDragVolume = (clientX: number, clientY: number) => {
  const deltaX = clientX - dragStartX.value
  const deltaY = clientY - dragStartY.value
  if (!dragMoved.value && Math.hypot(deltaX, deltaY) >= CLICK_DRAG_THRESHOLD_PX) {
    dragMoved.value = true
  }
  if (!dragMoved.value) return
  const delta = (deltaX - deltaY) / DRAG_DISTANCE
  emitVolume(dragStartValue.value + delta)
}

const cleanupPointerTracking = () => {
  const pointerId = dragPointer.value
  if (capturedElement && pointerId !== null) {
    try {
      if (capturedElement.hasPointerCapture?.(pointerId)) {
        capturedElement.releasePointerCapture(pointerId)
      }
    } catch {}
  }
  capturedElement = null
  dragPointer.value = null
  dragMoved.value = false
  window.removeEventListener('pointermove', handlePointerMove)
  window.removeEventListener('pointerup', handlePointerUp)
  window.removeEventListener('pointercancel', handlePointerCancel)
  window.removeEventListener('blur', cleanupPointerTracking)
}

let lastClickUpAt = 0

const handlePointerDown = (event: PointerEvent) => {
  if (props.disabled || dragging.value || event.button !== 0 || event.isPrimary === false) return
  clearClickMuteTimer()
  event.preventDefault()
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  target?.focus({ preventScroll: true })
  dragStartX.value = event.clientX
  dragStartY.value = event.clientY
  dragStartValue.value = safeVolume.value
  dragMoved.value = false
  dragPointer.value = event.pointerId
  if (target?.setPointerCapture) {
    try {
      target.setPointerCapture(event.pointerId)
      capturedElement = target
    } catch {}
  }
  window.addEventListener('pointermove', handlePointerMove)
  window.addEventListener('pointerup', handlePointerUp)
  window.addEventListener('pointercancel', handlePointerCancel)
  window.addEventListener('blur', cleanupPointerTracking)
}

const handlePointerMove = (event: PointerEvent) => {
  if (event.pointerId !== dragPointer.value) return
  if (!(event.buttons & 1)) {
    cleanupPointerTracking()
    return
  }
  updateDragVolume(event.clientX, event.clientY)
}

const handlePointerCancel = (event: PointerEvent) => {
  if (event.pointerId !== dragPointer.value) return
  cleanupPointerTracking()
}

const handlePointerUp = (event: PointerEvent) => {
  if (event.pointerId !== dragPointer.value) return
  const wasClick = !dragMoved.value
  cleanupPointerTracking()
  if (wasClick) {
    const now = Date.now()
    const isSecondClick = now - lastClickUpAt <= DOUBLE_CLICK_MUTE_DELAY_MS
    lastClickUpAt = isSecondClick ? 0 : now
    clearClickMuteTimer()
    if (!isSecondClick) {
      clickMuteTimer = setTimeout(() => {
        clickMuteTimer = null
        toggleMute()
      }, DOUBLE_CLICK_MUTE_DELAY_MS)
    }
  }
}

const handleDoubleClick = () => {
  lastClickUpAt = 0
  clearClickMuteTimer()
  if (props.disabled) return
  emitVolume(1)
  pulseFeedback()
}

const handleWheel = (event: WheelEvent) => {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey) return
  clearClickMuteTimer()
  event.preventDefault()
  const vertical = Math.abs(event.deltaY) >= Math.abs(event.deltaX)
  const dominantDelta = vertical ? event.deltaY : event.deltaX
  if (!dominantDelta) return
  adjustByStep(vertical ? (dominantDelta < 0 ? 1 : -1) : dominantDelta > 0 ? 1 : -1)
}

const handleKeydown = (event: KeyboardEvent) => {
  if (
    props.disabled ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey
  )
    return
  clearClickMuteTimer()
  switch (event.key) {
    case 'ArrowUp':
    case 'ArrowRight':
      adjustByStep(1)
      break
    case 'ArrowDown':
    case 'ArrowLeft':
      adjustByStep(-1)
      break
    case 'PageUp':
      adjustByStep(1, 2)
      break
    case 'PageDown':
      adjustByStep(-1, 2)
      break
    case 'Home':
      emitVolume(0)
      pulseFeedback()
      break
    case 'End':
      emitVolume(1)
      pulseFeedback()
      break
    case 'Enter':
      if (!event.repeat) toggleMute()
      break
    default:
      return
  }
  event.preventDefault()
  event.stopPropagation()
}

watch(
  safeVolume,
  (val) => {
    if (val > 0.001) lastNonZeroVolume.value = val
  },
  { immediate: true }
)

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) {
      clearClickMuteTimer()
      if (dragging.value) cleanupPointerTracking()
    }
  },
  { flush: 'sync' }
)

onUnmounted(() => {
  cleanupPointerTracking()
  clearWheelFeedbackTimer()
  clearClickMuteTimer()
})
</script>

<template>
  <bubbleBoxTrigger
    wrapper-tag="span"
    tag="div"
    class="windowVolumeDial"
    :class="{ 'is-dragging': dragging, 'is-disabled': disabled }"
    role="slider"
    :tabindex="disabled ? -1 : 0"
    :aria-disabled="disabled ? 'true' : undefined"
    :aria-label="label"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="volumePercent"
    :aria-valuetext="volumeLabel"
    :title="dialTitle"
    :shortcut="props.shortcut"
    :force-visible="activeFeedback"
    :style="dialStyle"
    @pointerdown="handlePointerDown"
    @lostpointercapture="cleanupPointerTracking"
    @dblclick.stop.prevent="handleDoubleClick"
    @wheel="handleWheel"
    @keydown="handleKeydown"
  >
    <span class="windowVolumeDial__ring" aria-hidden="true"></span>
  </bubbleBoxTrigger>
</template>

<style scoped lang="scss">
.windowVolumeDial {
  --volume-dial-progress-color: color-mix(in srgb, var(--accent) 72%, var(--text) 28%);
  --volume-dial-track-color: color-mix(in srgb, var(--border) 90%, transparent);
  position: relative;
  width: var(--volume-dial-size);
  height: var(--volume-dial-size);
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  user-select: none;
  touch-action: none;
  box-sizing: border-box;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    opacity 0.14s ease;
}

.windowVolumeDial::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border: 1px solid color-mix(in srgb, var(--accent) 18%, transparent);
  opacity: 0;
  transition: opacity 0.14s ease;
}

.windowVolumeDial:hover,
.windowVolumeDial:focus-visible,
.windowVolumeDial.is-dragging {
  --volume-dial-track-color: color-mix(in srgb, var(--accent) 18%, var(--border) 82%);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}

.windowVolumeDial:hover::after,
.windowVolumeDial:focus-visible::after,
.windowVolumeDial.is-dragging::after {
  opacity: 1;
}

.windowVolumeDial:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.windowVolumeDial.is-dragging {
  cursor: grabbing;
}

.windowVolumeDial.is-disabled,
.windowVolumeDial:disabled {
  opacity: 0.46;
  cursor: not-allowed;
  background: transparent;
}

.windowVolumeDial__ring,
.windowVolumeDial__ring::before {
  position: absolute;
  border-radius: inherit;
  pointer-events: none;
}

.windowVolumeDial__ring {
  position: absolute;
  inset: 4px;
  border-radius: inherit;
  background: conic-gradient(
    from -90deg,
    var(--volume-dial-progress-color) 0deg,
    var(--volume-dial-progress-color) var(--volume-dial-progress),
    var(--volume-dial-track-color) var(--volume-dial-progress),
    var(--volume-dial-track-color) 360deg
  );
}

.windowVolumeDial__ring::before {
  content: '';
  inset: 3px;
  border-radius: inherit;
  background: var(--bg);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border) 74%, transparent);
}
</style>
