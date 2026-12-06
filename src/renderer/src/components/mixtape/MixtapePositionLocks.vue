<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { PositionLockMarker } from '@renderer/composables/mixtape/positionLockMarkers'

defineProps<{ markers: PositionLockMarker[]; lane: number; busy: boolean }>()
const emit = defineEmits<{ toggle: [marker: PositionLockMarker] }>()
const { t } = useI18n()
const label = (marker: PositionLockMarker) =>
  t(marker.locked ? 'mixtape.unlockPair' : 'mixtape.lockPair', {
    first: marker.first.track.title,
    second: marker.second.track.title
  })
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
  transform: translate(-50%, -50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 24px;
  min-width: 26px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, currentColor 40%, var(--waveform-bg));
  border-radius: 6px;
  font-size: 11px;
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
