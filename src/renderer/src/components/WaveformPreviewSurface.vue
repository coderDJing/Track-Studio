<script setup lang="ts">
import { useTemplateRef } from 'vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

defineProps<{
  active: boolean
  playheadStyle: Record<string, string | undefined>
}>()
const emit = defineEmits<{ stop: [event: MouseEvent] }>()
const surface = useTemplateRef<HTMLElement>('surface')

const handleStop = (event: MouseEvent) => {
  event.stopPropagation()
  if (event.detail === 0 && surface.value && surface.value.tabIndex >= 0) {
    surface.value.focus({ preventScroll: true })
  }
  emit('stop', event)
}
</script>
<template>
  <div ref="surface" class="cell-waveform">
    <div class="waveform-preview-stop-slot">
      <bubbleBoxTrigger
        v-if="active"
        tag="button"
        class="waveform-preview-stop"
        type="button"
        :aria-label="t('tracks.stopPreview')"
        :title="t('tracks.stopPreview')"
        @click="handleStop"
      />
    </div>
    <div class="waveform-preview-shell">
      <slot />
      <div v-if="active" class="waveform-preview-playhead" :style="playheadStyle"></div>
    </div>
  </div>
</template>
<style lang="scss" scoped>
.cell-waveform {
  --waveform-preview-height: 24px;
  height: 100%;
  box-sizing: border-box;
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  flex-shrink: 0;
  padding: 0 12px 0 7px;
  position: relative;
  cursor: default;
  gap: 6px;
  background: var(--waveform-bg);
}

.waveform-preview-stop-slot {
  width: 18px;
  height: var(--waveform-preview-height);
  flex: 0 0 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.waveform-preview-shell {
  position: relative;
  width: 100%;
  height: var(--waveform-preview-height);
  flex: 1 1 auto;
  min-width: 0;
  background: var(--waveform-bg);
  isolation: isolate;
  overflow: visible;
}

:slotted(.waveform-preview-canvas) {
  width: 100%;
  height: var(--waveform-preview-height);
  display: block;
  color: var(--text-weak);
  pointer-events: none;
}

:slotted(.waveform-preview-placeholder) {
  position: absolute;
  inset: 0;
  display: block;
  padding: 0 4px;
  color: var(--text-weak);
  font-size: 11px;
  line-height: var(--waveform-preview-height);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: auto;
}

.waveform-preview-playhead {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 7px;
  background: transparent;
  transform: translateX(-50%);
  pointer-events: none;
  z-index: 2;
  opacity: 1;
}

.waveform-preview-playhead::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    transparent 0,
    transparent 18%,
    var(--waveform-playhead-veil, rgba(248, 250, 252, 0.18)) 35%,
    var(--waveform-playhead-needle, rgba(248, 250, 252, 0.98)) 50%,
    var(--waveform-playhead-veil, rgba(248, 250, 252, 0.18)) 65%,
    transparent 82%,
    transparent 100%
  );
}

.waveform-preview-stop {
  width: 16px;
  height: 16px;
  background: var(--accent);
  border: 1px solid var(--border);
  border-radius: 50%;
  padding: 0;
  cursor: pointer;
  z-index: 3;
  opacity: 0.95;
  appearance: none;
  outline: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow:
    0 1px 3px rgba(0, 0, 0, 0.2),
    inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  transition:
    transform 120ms ease,
    box-shadow 120ms ease,
    opacity 120ms ease;
}

.waveform-preview-stop::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 1px;
  background: var(--bg);
}

.waveform-preview-stop:hover {
  opacity: 1;
  transform: scale(1.05);
  box-shadow:
    0 2px 6px rgba(0, 0, 0, 0.28),
    inset 0 0 0 1px rgba(255, 255, 255, 0.18);
}

.waveform-preview-stop:active {
  transform: scale(0.98);
}

.waveform-preview-stop:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
