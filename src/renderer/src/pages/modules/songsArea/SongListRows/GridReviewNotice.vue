<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'

const runtime = useRuntimeStore()
const undo = shallowRef<() => void>()
const undoButtonRef = useTemplateRef<HTMLButtonElement>('undoButtonRef')
let timer: ReturnType<typeof setTimeout> | undefined
let paused = false

const showAbovePlayer = computed(
  () => runtime.mainWindowBrowseMode === 'browser' && Boolean(runtime.playingData.playingSong)
)

function clearHideTimer() {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

function scheduleHide() {
  clearHideTimer()
  if (!undo.value || paused) return
  timer = setTimeout(() => {
    timer = undefined
    undo.value = undefined
  }, 6000)
}

function pauseHide() {
  paused = true
  clearHideTimer()
}

function resumeHide() {
  paused = false
  scheduleHide()
}

function dismiss() {
  clearHideTimer()
  paused = false
  undo.value = undefined
}

function show(action: () => void, focusUndo = false) {
  paused = false
  undo.value = action
  scheduleHide()
  if (focusUndo) {
    void nextTick(() => {
      undoButtonRef.value?.focus({ preventScroll: true })
    })
  }
}

function undoReview() {
  const action = undo.value
  dismiss()
  action?.()
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (!undo.value || event.key !== 'Escape') return
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  dismiss()
}

watch(undo, (active) => {
  if (typeof window === 'undefined') return
  if (active) {
    window.addEventListener('keydown', handleWindowKeydown, true)
  } else {
    window.removeEventListener('keydown', handleWindowKeydown, true)
  }
})

onBeforeUnmount(() => {
  clearHideTimer()
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleWindowKeydown, true)
  }
})
defineExpose({ show })
</script>

<template>
  <Teleport to="body">
    <div class="grid-review-live" role="status" aria-live="polite" aria-atomic="true">
      <div
        v-if="undo"
        class="grid-review-notice"
        :class="{ 'grid-review-notice--above-player': showAbovePlayer }"
        @mouseenter="pauseHide"
        @mouseleave="resumeHide"
        @focusin="pauseHide"
        @focusout="resumeHide"
      >
        <span>{{ t('tracks.gridReviewDone') }}</span>
        <button ref="undoButtonRef" type="button" @click="undoReview">
          {{ t('tracks.gridReviewUndo') }}
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.grid-review-notice {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: var(--z-popover);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text);
  background: var(--bg-elev);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.25);
  font-size: 13px;

  &.grid-review-notice--above-player {
    bottom: 76px;
  }

  button {
    background: transparent;
    border: 0;
    border-radius: 3px;
    padding: 4px 6px;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;

    &:hover {
      background: var(--hover);
    }

    &:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
  }
}
</style>
