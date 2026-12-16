<script setup lang="ts">
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
const props = defineProps<{
  loopDisabled: boolean
  loopActive: boolean
  loopBeatLabel: string
  compact?: boolean
}>()
const emit = defineEmits<{
  (event: 'loop-step-down'): void
  (event: 'toggle-loop'): void
  (event: 'loop-step-up'): void
}>()
</script>

<template>
  <div class="overview__loop-control">
    <bubbleBoxTrigger
      wrapper-tag="span"
      tag="button"
      type="button"
      class="overview__loop-arrow"
      :disabled="props.loopDisabled"
      :title="t('horizontalBrowse.loopShorten')"
      :aria-label="t('horizontalBrowse.loopShorten')"
      @click="emit('loop-step-down')"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M10.5 3.5 6 8l4.5 4.5"></path>
      </svg>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      wrapper-tag="span"
      tag="button"
      type="button"
      class="overview__loop-value"
      :class="{ 'is-active': props.loopActive }"
      :disabled="props.loopDisabled"
      :title="t('horizontalBrowse.toggleLoop')"
      :aria-label="t('horizontalBrowse.toggleLoop')"
      :aria-pressed="props.loopActive"
      @click="emit('toggle-loop')"
    >
      <span v-if="props.compact" class="loop-label">Loop</span>
      {{ props.loopBeatLabel }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      wrapper-tag="span"
      tag="button"
      type="button"
      class="overview__loop-arrow"
      :disabled="props.loopDisabled"
      :title="t('horizontalBrowse.loopLengthen')"
      :aria-label="t('horizontalBrowse.loopLengthen')"
      @click="emit('loop-step-up')"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M5.5 3.5 10 8l-4.5 4.5"></path>
      </svg>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.overview__loop-control {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.overview__loop-arrow,
.overview__loop-value {
  height: 22px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  box-sizing: border-box;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
}

.overview__loop-arrow {
  width: 22px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.overview__loop-arrow svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.overview__loop-value {
  min-width: 44px;
  padding: 0 9px;
  font-size: 11px;
  line-height: 20px;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.overview__loop-arrow:hover:not(:disabled),
.overview__loop-value:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--hover);
}

.overview__loop-value.is-active {
  color: var(--shell-cue-accent, #cca700);
  border-color: color-mix(in srgb, var(--shell-cue-accent, #cca700) 65%, var(--border));
  background: color-mix(in srgb, var(--shell-cue-accent, #cca700) 16%, var(--bg-elev));
  box-shadow: none;
}

:global(.theme-light) .overview__loop-value.is-active {
  color: #8a5a00;
  border-color: color-mix(in srgb, #8a5a00 55%, var(--border));
  background: color-mix(in srgb, #bf8803 16%, var(--bg-elev));
}

.overview__loop-arrow:disabled,
.overview__loop-value:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.loop-label {
  margin-inline-end: 4px;
}
.overview__loop-control button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
