<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { PositionLockMarker } from '@renderer/composables/mixtape/positionLockMarkers'

const props = defineProps<{ markers: PositionLockMarker[]; lane: number; busy: boolean }>()
const emit = defineEmits<{ toggle: [marker: PositionLockMarker] }>()
const { t } = useI18n()
const label = (marker: PositionLockMarker) =>
  t(marker.locked ? 'mixtape.unlockPair' : 'mixtape.lockPair', {
    first: marker.first.track.title,
    second: marker.second.track.title
  })
function handleLockKeydown(marker: PositionLockMarker, event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key === 'l' || event.key === 'L') {
    if (props.busy) return
    event.preventDefault()
    event.stopPropagation()
    emit('toggle', marker)
    return
  }
  const forward = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  const backward = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  if (forward || backward || event.key === 'Home' || event.key === 'End') {
    const parent = (event.currentTarget as HTMLElement | null)?.closest(
      '.position-link'
    )?.parentElement
    if (!parent) return
    const buttons = [...parent.querySelectorAll<HTMLButtonElement>('button.position-lock')]
    const idx = buttons.indexOf(event.currentTarget as HTMLButtonElement)
    const next =
      event.key === 'Home'
        ? buttons[0]
        : event.key === 'End'
          ? buttons.at(-1)
          : buttons[idx + (forward ? 1 : -1)]
    if (!next || next === event.currentTarget) return
    event.preventDefault()
    event.stopPropagation()
    next.focus({ preventScroll: true })
  }
}
</script>

<template>
  <div
    v-for="marker in markers.filter((item) => item.lane === lane)"
    :key="marker.key"
    class="position-link"
    :class="{ 'is-locked': marker.locked }"
    :style="{
      left: marker.left + 'px',
      width: marker.width + 'px',
      bottom: marker.stack * 28 + 'px'
    }"
  >
    <span v-if="marker.width >= 44" class="position-link__range" aria-hidden="true"></span>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="position-lock"
      :class="{ 'is-locked': marker.locked }"
      :title="label(marker)"
      :aria-label="label(marker)"
      :aria-pressed="marker.locked"
      :aria-disabled="busy"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop.prevent
      @keydown="handleLockKeydown(marker, $event)"
      @click.stop="!busy && emit('toggle', marker)"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path
          :d="marker.locked ? 'M8 10V7a4 4 0 0 1 8 0v3' : 'M8 10V7a4 4 0 0 1 7.5-2'"
          stroke-linecap="round"
        />
      </svg>
      <span v-if="marker.showLabel">{{
        t(marker.locked ? 'mixtape.pairLocked' : 'mixtape.lockPairShort')
      }}</span>
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped>
.position-link {
  position: absolute;
  z-index: 7;
  height: 0;
  transform: translateX(-50%);
  pointer-events: none;
  color: var(--text-secondary);
}
.position-link.is-locked {
  color: var(--mixtape-link-ink);
}
.position-link__range {
  position: absolute;
  inset-inline: 0;
  height: 1px;
  background: currentColor;
  opacity: 0.44;
}
.position-link:not(.is-locked) .position-link__range {
  opacity: 0.2;
}
.position-link__range::after,
.position-link__range::before {
  content: '';
  position: absolute;
  top: -3px;
  height: 7px;
  width: 2px;
  border-radius: 1px;
  background: currentColor;
}
.position-link__range::after {
  right: 0;
}
.position-lock {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translate(-50%, -85%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 20px;
  min-width: 24px;
  padding: 0 6px;
  border: 1px solid color-mix(in srgb, currentColor 40%, var(--waveform-bg));
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  color: inherit;
  background: var(--waveform-bg-elev);
  cursor: pointer;
  pointer-events: auto;
}
.position-lock.is-locked {
  background: color-mix(in srgb, var(--mixtape-link-ink) 14%, var(--waveform-bg-elev));
}
.position-lock:hover {
  border-color: currentColor;
}
.position-lock:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
</style>
