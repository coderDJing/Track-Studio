<script setup lang="ts">
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
defineProps<{ marked: boolean; label: string; disabled?: boolean; playback?: boolean }>()
defineEmits<{ activate: [] }>()
function handleFlagKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['[', ']', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const host = (event.currentTarget as HTMLElement | null)?.parentElement
  const flags = host ? [...host.querySelectorAll<HTMLButtonElement>('button.review-flag')] : []
  if (flags.length < 2) return
  const idx = flags.indexOf(event.currentTarget as HTMLButtonElement)
  const next =
    event.key === 'Home'
      ? flags[0]
      : event.key === 'End'
        ? flags.at(-1)
        : flags[idx + (event.key === ']' || event.key === 'ArrowRight' ? 1 : -1)]
  if (!next || next === event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  next.focus({ preventScroll: true })
}
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    class="review-flag"
    :class="{ 'is-marked': marked }"
    :title="label"
    :aria-label="label"
    :aria-pressed="playback ? undefined : marked"
    :aria-disabled="disabled || undefined"
    @pointerdown.stop
    @mousedown.stop
    @dblclick.stop.prevent
    @keydown="handleFlagKeydown"
    @click.stop="!disabled && $emit('activate')"
  >
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4.5 17V3.5c3.5-2.2 7 2.2 11 0V12c-4 2.1-7.5-2.1-11 0" />
    </svg>
  </BubbleBoxTrigger>
</template>
<style scoped>
.review-flag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 26px;
  height: 25px;
  padding: 3px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-weak);
  cursor: pointer;
}
.review-flag svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.55;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.review-flag.is-marked {
  color: var(--warning-text);
}
.review-flag.is-marked svg {
  fill: currentColor;
}
.review-flag:hover {
  background: var(--hover);
}
.review-flag:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.review-flag[aria-disabled='true'] {
  opacity: 0.55;
  cursor: default;
}
.timeline-review-flag {
  position: absolute;
  z-index: 6;
  transform: translateX(-50%);
  width: 20px;
  height: 20px;
  background: var(--waveform-bg-elev);
}
</style>
