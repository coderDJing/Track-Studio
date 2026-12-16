<script setup lang="ts">
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type { HorizontalBrowseBandKey } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseFaderControls'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useHorizontalBrowseAutoGain } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseAutoGain'
import { t } from '@renderer/utils/translate'

type HorizontalBrowseBandState = Record<HorizontalBrowseBandKey, boolean>

const props = defineProps<{
  deck: HorizontalBrowseDeckKey
  bands: HorizontalBrowseBandState
  cueMonitorEnabled: boolean
  cueMonitorDisabled: boolean
}>()

const emit = defineEmits<{
  (event: 'toggle-band', deck: HorizontalBrowseDeckKey, band: HorizontalBrowseBandKey): void
  (event: 'toggle-cue-monitor', deck: HorizontalBrowseDeckKey): void
}>()

const bandLabels: Record<HorizontalBrowseBandKey, string> = {
  high: 'HI',
  mid: 'MID',
  low: 'LOW'
}

const bandKeys: HorizontalBrowseBandKey[] = ['high', 'mid', 'low']
const { autoGainEnabled, autoGainStatus, autoGainTitle, toggleAutoGain } =
  useHorizontalBrowseAutoGain(props.deck)
</script>

<template>
  <div class="deck-band-controls" :class="`deck-band-controls--${props.deck}`">
    <bubbleBoxTrigger
      wrapper-tag="span"
      tag="button"
      class="deck-band-controls__button deck-band-controls__button--auto-gain"
      :class="[
        `is-auto-gain-${autoGainStatus}`,
        {
          'is-active': autoGainEnabled && autoGainStatus !== 'off',
          'is-pending': autoGainStatus === 'pending',
          'is-unavailable': autoGainStatus === 'unavailable'
        }
      ]"
      type="button"
      :title="autoGainTitle"
      :aria-pressed="autoGainEnabled"
      :aria-label="autoGainTitle"
      @click.stop="toggleAutoGain"
    >
      A.Gain
    </bubbleBoxTrigger>
    <button
      v-for="band in bandKeys"
      :key="band"
      class="deck-band-controls__button"
      :class="[`deck-band-controls__button--${band}`, { 'is-active': props.bands[band] }]"
      type="button"
      :aria-pressed="props.bands[band]"
      :aria-label="
        t(props.bands[band] ? 'horizontalBrowse.bandActive' : 'horizontalBrowse.bandCut', {
          band: bandLabels[band]
        })
      "
      @click.stop="emit('toggle-band', props.deck, band)"
    >
      {{ bandLabels[band] }}
    </button>
    <bubbleBoxTrigger
      wrapper-tag="span"
      wrapper-class="deck-band-controls__cue-monitor-wrap"
      tag="button"
      class="deck-band-controls__button deck-band-controls__button--cue-monitor"
      :class="{ 'is-active': props.cueMonitorEnabled }"
      type="button"
      :disabled="props.cueMonitorDisabled"
      :title="t('horizontalBrowse.cueMonitorTitle')"
      :aria-pressed="props.cueMonitorEnabled"
      :aria-label="
        t(
          props.cueMonitorEnabled
            ? 'horizontalBrowse.cueMonitorOn'
            : 'horizontalBrowse.cueMonitorOff'
        )
      "
      @click.stop="emit('toggle-cue-monitor', props.deck)"
    >
      CUE
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.deck-band-controls {
  display: flex;
  flex-direction: column;
  gap: 2px;
  align-items: center;
  justify-content: center;
  align-self: stretch;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  padding: 6px 5px 6px 2px;
}

.deck-band-controls--top {
  justify-content: flex-end;
}

.deck-band-controls--bottom {
  justify-content: flex-start;
}

.deck-band-controls__button {
  position: relative;
  overflow: hidden;
  width: 34px;
  height: 15px;
  padding: 0 0 0 2px;
  border: 1px solid var(--border-strong, var(--shell-border));
  border-radius: 3px;
  background: var(--vscode-btn-bg, var(--bg-elev));
  color: var(--text-weak, var(--text));
  font-size: 9px;
  font-weight: 500;
  line-height: 1;
  box-sizing: border-box;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.deck-band-controls__button:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--vscode-btn-hover, var(--hover));
  color: var(--text-bright, var(--text));
}

.deck-band-controls__button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}

.deck-band-controls__button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.deck-band-controls__button--auto-gain {
  font-size: 7.5px;
}

.deck-band-controls__button--high:not(.is-active),
.deck-band-controls__button--mid:not(.is-active),
.deck-band-controls__button--low:not(.is-active) {
  color: var(--text-weak, var(--text));
  text-decoration: line-through;
}

.deck-band-controls__cue-monitor-wrap {
  margin-top: 6px;
  position: relative;
}

.deck-band-controls__cue-monitor-wrap::before {
  content: '';
  position: absolute;
  top: -4px;
  left: 4px;
  right: 4px;
  height: 1px;
  background: var(--shell-border);
}

.deck-band-controls__button--auto-gain.is-active:not(.is-unavailable) {
  --band-color: var(--shell-cue-accent, #cca700);
}

.deck-band-controls__button--auto-gain.is-pending {
  animation: deck-auto-gain-pulse 1.1s ease-in-out infinite;
}

.deck-band-controls__button--auto-gain.is-unavailable {
  border-color: color-mix(in srgb, var(--danger-text, #f14c4c) 50%, var(--border-strong));
  color: var(--danger-text, #f14c4c);
}

.deck-band-controls__button--auto-gain.is-unavailable::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 2px;
  background: var(--danger-text, #f14c4c);
}

.deck-band-controls__button--high.is-active {
  --band-color: #3794ff;
}

.deck-band-controls__button--mid.is-active {
  --band-color: #4ec9b0;
}

.deck-band-controls__button--low.is-active {
  --band-color: var(--danger-text, #f14c4c);
}

:global(.theme-light) .deck-band-controls__button--auto-gain.is-active:not(.is-unavailable),
:global(.theme-light) .deck-band-controls__button--cue-monitor.is-active {
  --band-color: #996600;
}

:global(.theme-light) .deck-band-controls__button--high.is-active {
  --band-color: #0066b8;
}

:global(.theme-light) .deck-band-controls__button--mid.is-active {
  --band-color: #0f7b6c;
}

.deck-band-controls__button--cue-monitor {
  width: 34px;
  height: 15px;
  border-radius: 3px;
  font-size: 8.5px;
  letter-spacing: 0.02em;
}

.deck-band-controls__button.is-active {
  border-color: color-mix(in srgb, var(--band-color, var(--accent)) 48%, var(--border-strong));
  background: var(--vscode-btn-hover, var(--hover));
  color: var(--text-bright, var(--text));
  font-weight: 600;
}

.deck-band-controls__button.is-active::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 2px;
  background: var(--band-color, var(--accent));
}

.deck-band-controls__button--cue-monitor.is-active {
  --band-color: var(--shell-cue-accent, #cca700);
}

@keyframes deck-auto-gain-pulse {
  0%,
  100% {
    box-shadow: inset 2px 0 0 #cca700;
  }

  50% {
    box-shadow: inset 3px 0 0 #cca700;
  }
}
</style>
