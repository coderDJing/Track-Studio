<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import singleCheckbox from '../singleCheckbox.vue'
import {
  defaultMixtapeOrderOptions,
  orderBpmTolerance,
  type MixtapeOrderOptions
} from '@shared/mixtapeHarmonicOrder'

defineProps<{ inline?: boolean }>()
const options = defineModel<MixtapeOrderOptions>({ required: true })
const { t } = useI18n()
const keys = ['keyPriority', 'energyWeight'] as const
function changeWeight(key: (typeof keys)[number], event: Event) {
  const value = (event.currentTarget as HTMLInputElement).valueAsNumber
  if (Number.isFinite(value)) options.value[key] = value / 100
}
</script>

<template>
  <BubbleBoxTrigger
    v-if="!inline"
    tag="button"
    type="button"
    class="order-options-trigger"
    popovertarget="order-options-panel"
    :title="t('mixtape.harmonicOrder.options')"
    :aria-label="t('mixtape.harmonicOrder.options')"
    aria-haspopup="dialog"
  >
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3 6h4m4 0h6M3 14h8m4 0h2" />
      <circle cx="9" cy="6" r="2" />
      <circle cx="13" cy="14" r="2" />
    </svg>
  </BubbleBoxTrigger>
  <div
    :id="inline ? undefined : 'order-options-panel'"
    :class="inline ? 'embedded' : 'floating'"
    :popover="inline ? undefined : 'auto'"
    :role="inline ? 'group' : 'dialog'"
    :aria-label="t('mixtape.harmonicOrder.options')"
    @keydown.stop
  >
    <div class="panel-heading">
      <strong>{{ t('mixtape.harmonicOrder.options') }}</strong>
      <button type="button" @click="options = { ...defaultMixtapeOrderOptions }">
        {{ t('mixtape.harmonicOrder.reset') }}
      </button>
    </div>
    <div class="weights">
      <label v-for="key in keys" :key="key">
        <span>{{ t('mixtape.harmonicOrder.' + key) }}</span>
        <input
          type="range"
          :autofocus="!inline && key === 'keyPriority'"
          :aria-label="t('mixtape.harmonicOrder.' + key)"
          :data-weight="key"
          min="0"
          max="100"
          step="5"
          :value="options[key] * 100"
          @change="changeWeight(key, $event)"
        />
        <span class="ends">
          <span>{{ key === 'keyPriority' ? 'BPM' : t('mixtape.harmonicOrder.weak') }}</span>
          <span v-if="key === 'keyPriority' && orderBpmTolerance(options[key])" class="goal"
            >≤ {{ orderBpmTolerance(options[key]) }} BPM</span
          >
          <span>{{
            t('mixtape.harmonicOrder.' + (key === 'keyPriority' ? 'key' : 'strong'))
          }}</span>
        </span>
      </label>
    </div>
    <div class="endpoints">
      <singleCheckbox v-model="options.allowPitch" class="pitch-option" size="compact">
        {{ t('mixtape.harmonicOrder.allowPitch') }}
      </singleCheckbox>
      <singleCheckbox v-model="options.keepFirst" size="compact">
        {{ t('mixtape.harmonicOrder.keepFirst') }}
      </singleCheckbox>
      <singleCheckbox v-model="options.keepLast" size="compact">
        {{ t('mixtape.harmonicOrder.keepLast') }}
      </singleCheckbox>
    </div>
  </div>
</template>
<style scoped>
.order-options-trigger {
  display: grid;
  place-items: center;
  padding: 4px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  anchor-name: --order-options;
}
.order-options-trigger:hover,
.order-options-trigger:focus-visible {
  background: var(--hover);
  color: var(--text);
}
.order-options-trigger svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
}
.embedded {
  margin-top: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--border);
}
.embedded .weights {
  grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));
  gap: 8px 26px;
}
.embedded .pitch-option {
  flex-basis: auto;
}
.embedded .endpoints {
  justify-content: flex-start;
  gap: 10px 22px;
}
.floating {
  position: fixed;
  inset: auto;
  position-anchor: --order-options;
  position-area: top span-left;
  position-try-fallbacks: flip-block;
  justify-self: end;
  margin: 5px 0;
  width: 226px;
  max-height: calc(100dvh - 20px);
  overflow-y: auto;
  max-width: calc(100vw - 16px);
  box-sizing: border-box;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 4px 18px var(--mixtape-menu-shadow);
  font: inherit;
}
.panel-heading,
.ends,
.endpoints {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.panel-heading strong {
  font-size: 13px;
}
.panel-heading button {
  background: transparent;
  border: 0;
  color: var(--text-secondary);
  font: inherit;
  padding: 3px;
  cursor: pointer;
}
.panel-heading button:hover {
  color: var(--accent);
}
.weights {
  display: grid;
  gap: 10px;
  margin: 10px 0;
}
.weights label {
  display: grid;
  gap: 3px;
}
input {
  accent-color: var(--accent);
}
input[type='range'] {
  width: 100%;
  margin: 1px 0;
  cursor: pointer;
}
.ends {
  color: var(--text-weak);
  font-size: 11px;
}
.endpoints {
  padding-top: 9px;
  border-top: 1px solid var(--border);
  gap: 8px;
  flex-wrap: wrap;
}
.goal {
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}
.pitch-option {
  flex-basis: 100%;
}
</style>
