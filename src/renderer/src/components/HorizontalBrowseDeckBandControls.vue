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
  width: 34px;
  height: 15px;
  padding: 0 0 0 2px;
  border: 1px solid var(--shell-border);
  border-radius: 3px;
  background: var(--bg-chrome, var(--shell-panel));
  color: var(--text-muted, var(--text-weak));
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
  border-color: var(--border-strong, var(--shell-border));
  background: var(--vscode-btn-hover, var(--hover));
  color: var(--text-bright, var(--text));
}

.deck-band-controls__button:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.deck-band-controls__button--auto-gain {
  font-size: 7.5px;
}

.deck-band-controls__button--high:not(.is-active),
.deck-band-controls__button--mid:not(.is-active),
.deck-band-controls__button--low:not(.is-active) {
  color: var(--text-weak);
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
  --band-color: #cca700;
}

.deck-band-controls__button--auto-gain.is-pending {
  animation: deck-auto-gain-pulse 1.1s ease-in-out infinite;
}

.deck-band-controls__button--auto-gain.is-unavailable {
  border-color: var(--shell-border);
  box-shadow: inset 2px 0 0 var(--danger-text, #f14c4c);
  color: var(--danger-text, #f14c4c);
}

.deck-band-controls__button--high.is-active {
  --band-color: #3794ff;
}

.deck-band-controls__button--mid.is-active {
  --band-color: #4ec9b0;
}

.deck-band-controls__button--low.is-active {
  --band-color: #f14c4c;
}

.deck-band-controls__button--cue-monitor {
  width: 34px;
  height: 15px;
  border-radius: 3px;
  font-size: 8.5px;
  letter-spacing: 0.02em;
}

.deck-band-controls__button.is-active {
  border-color: var(--border-strong, var(--shell-border));
  background: var(--bg-elev);
  color: var(--text-bright, var(--text));
  font-weight: 600;
  box-shadow: inset 2px 0 0 var(--band-color, var(--accent));
}

.deck-band-controls__button--cue-monitor.is-active {
  --band-color: var(--shell-cue-accent, #cca700);
  border-color: var(--border-strong, var(--shell-border));
  background: var(--bg-elev);
  color: var(--text-bright, var(--text));
  box-shadow: inset 2px 0 0 var(--band-color);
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
