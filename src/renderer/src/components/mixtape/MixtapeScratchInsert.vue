<script setup lang="ts">
import { ref, nextTick, onScopeDispose } from 'vue'
import type { StudioFxRange } from '@shared/mixtapeStudioTransitionFx'
import MixtapeScratchMenu from './MixtapeScratchMenu.vue'

const props = defineProps<{ disabled: boolean }>()
const emit = defineEmits<{ insert: [range: StudioFxRange, beats: number] }>()
const trigger = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const location = ref<{ x: number; y: number }>()
let timer: number | undefined
function close() {
  window.clearTimeout(timer)
  location.value = undefined
}
function show() {
  window.clearTimeout(timer)
  button.value = trigger.value?.querySelector('button') ?? undefined
  if (!button.value || props.disabled) return
  const rect = button.value.getBoundingClientRect()
  location.value = { x: rect.right, y: rect.top }
}
function hover() {
  window.clearTimeout(timer)
  timer = window.setTimeout(show, 150)
}
function leave() {
  window.clearTimeout(timer)
  timer = window.setTimeout(close, 210)
}
async function enter() {
  show()
  await nextTick()
  button.value?.parentElement
    ?.querySelector<HTMLElement>('[data-choice]')
    ?.focus({ preventScroll: true })
}
function choose(range: StudioFxRange, beats: number) {
  close()
  emit('insert', range, beats)
}
function onTriggerKeydown(event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Escape' && location.value) {
    event.preventDefault()
    event.stopPropagation()
    close()
    button.value?.focus({ preventScroll: true })
  } else if (
    !location.value &&
    (event.key === 'ArrowRight' || event.key === 'ArrowDown') &&
    event.target instanceof HTMLButtonElement
  ) {
    event.preventDefault()
    event.stopPropagation()
    void enter()
  }
}
onScopeDispose(close)
</script>
<template>
  <div ref="trigger" @pointerenter="hover" @pointerleave="leave" @keydown="onTriggerKeydown">
    <slot :enter="enter" :expanded="!!location" />
    <MixtapeScratchMenu
      v-if="location && button && !disabled"
      :anchor="button"
      :range="{ start: 0, end: 1 }"
      :x="location.x"
      :y="location.y"
      insert
      hover
      @apply="choose"
      @close="close"
    />
  </div>
</template>
