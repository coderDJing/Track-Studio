<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import singleCheckbox from '../singleCheckbox.vue'
import {
  defaultMixtapeOrderOptions,
  energyArcs,
  orderBpmTolerance,
  type MixtapeEnergyArc,
  type MixtapeOrderOptions
} from '@shared/mixtapeHarmonicOrder'

const props = defineProps<{ inline?: boolean }>()
const options = defineModel<MixtapeOrderOptions>({ required: true })
const { t } = useI18n()
const panelRef = ref<HTMLElement>()
const keys = ['keyPriority', 'energyWeight'] as const
const presets = [
  { id: 'bpm', keyPriority: 0.2, energyWeight: 0.2 },
  { id: 'balanced', keyPriority: 0.5, energyWeight: 0.35 },
  { id: 'harmonic', keyPriority: 0.85, energyWeight: 0.25 }
] as const
function applyPreset(preset: (typeof presets)[number]) {
  options.value = {
    ...options.value,
    keyPriority: preset.keyPriority,
    energyWeight: preset.energyWeight
  }
}
function isPresetActive(preset: (typeof presets)[number]) {
  return (
    Math.abs(options.value.keyPriority - preset.keyPriority) < 0.01 &&
    Math.abs(options.value.energyWeight - preset.energyWeight) < 0.01
  )
}
function changeWeight(key: (typeof keys)[number], event: Event) {
  const value = (event.currentTarget as HTMLInputElement).valueAsNumber
  if (Number.isFinite(value)) options.value[key] = value / 100
}
function resetWeight(key: (typeof keys)[number]) {
  options.value = { ...options.value, [key]: defaultMixtapeOrderOptions[key] }
}
function wheelWeight(key: (typeof keys)[number], event: WheelEvent) {
  if (!event.deltaY) return
  const step = event.shiftKey ? 1 : 5
  const current = Math.round(options.value[key] * 100)
  const next = Math.max(0, Math.min(100, current + (event.deltaY < 0 ? step : -step)))
  if (next !== current) options.value = { ...options.value, [key]: next / 100 }
}
function setEnergyArc(arc: MixtapeEnergyArc) {
  options.value = {
    ...options.value,
    energyArc: arc,
    ...(arc !== 'auto' && options.value.energyWeight < 0.35 ? { energyWeight: 0.65 } : {})
  }
}
function onWeightKeydown(key: (typeof keys)[number], event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || (!event.shiftKey && (event.key === '0' || event.code === 'KeyR'))) {
    event.preventDefault()
    event.stopPropagation()
    resetWeight(key)
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    event.stopPropagation()
    const current = Math.round(options.value[key] * 100)
    const next = Math.max(0, Math.min(100, current + (event.key === 'PageUp' ? 20 : -20)))
    if (next !== current) options.value = { ...options.value, [key]: next / 100 }
  }
}
function onPresetsGroupKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (idx < 0) return
  event.preventDefault()
  event.stopPropagation()
  const nextIdx = (idx + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}
function onPresetWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const currentIdx = presets.findIndex((p) => isPresetActive(p))
  const nextIdx =
    currentIdx < 0
      ? 1
      : Math.max(0, Math.min(presets.length - 1, currentIdx + (delta > 0 ? 1 : -1)))
  const target = presets[nextIdx]
  if (target) applyPreset(target)
}
function onEnergyArcWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const cur = options.value.energyArc ?? 'auto'
  const idx = energyArcs.indexOf(cur)
  if (idx < 0) return
  const next = energyArcs[Math.max(0, Math.min(energyArcs.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== cur) setEnergyArc(next)
}
function onPanelKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (!props.inline && event.key === 'Escape') {
    event.preventDefault()
    panelRef.value?.hidePopover()
    return
  }
  if (
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  if (event.target instanceof HTMLInputElement) return
  if (/^[1-3]$/.test(event.key)) {
    const target = presets[Number(event.key) - 1]
    if (target) {
      event.preventDefault()
      applyPreset(target)
    }
  } else if (event.key === '[' || event.key === ']') {
    const cur = options.value.energyArc ?? 'auto'
    const idx = energyArcs.indexOf(cur)
    const next =
      energyArcs[Math.max(0, Math.min(energyArcs.length - 1, idx + (event.key === ']' ? 1 : -1)))]
    if (next && next !== cur) {
      event.preventDefault()
      setEnergyArc(next)
    }
  } else if (event.code === 'KeyP') {
    event.preventDefault()
    options.value = { ...options.value, allowPitch: !options.value.allowPitch }
  } else if (event.code === 'KeyF') {
    event.preventDefault()
    options.value = { ...options.value, keepFirst: !options.value.keepFirst }
  } else if (event.code === 'KeyL') {
    event.preventDefault()
    options.value = { ...options.value, keepLast: !options.value.keepLast }
  } else if (event.code === 'KeyR' && isModified.value) {
    event.preventDefault()
    options.value = { ...defaultMixtapeOrderOptions }
  }
}
const isModified = computed(
  () =>
    Math.abs(options.value.keyPriority - defaultMixtapeOrderOptions.keyPriority) >= 0.005 ||
    Math.abs(options.value.energyWeight - defaultMixtapeOrderOptions.energyWeight) >= 0.005 ||
    options.value.allowPitch !== defaultMixtapeOrderOptions.allowPitch ||
    options.value.keepFirst !== defaultMixtapeOrderOptions.keepFirst ||
    options.value.keepLast !== defaultMixtapeOrderOptions.keepLast ||
    options.value.tempoDirection !== defaultMixtapeOrderOptions.tempoDirection ||
    (options.value.energyArc ?? 'auto') !== defaultMixtapeOrderOptions.energyArc
)
</script>

<template>
  <BubbleBoxTrigger
    v-if="!inline"
    tag="button"
    type="button"
    class="order-options-trigger"
    :class="{ 'is-modified': isModified }"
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
    ref="panelRef"
    :class="inline ? 'embedded' : 'floating'"
    :popover="inline ? undefined : 'auto'"
    :role="inline ? 'group' : 'dialog'"
    :aria-label="t('mixtape.harmonicOrder.options')"
    @keydown="onPanelKeydown"
  >
    <div class="panel-heading">
      <strong>{{ t('mixtape.harmonicOrder.options') }}</strong>
      <button
        type="button"
        :disabled="!isModified"
        @click="options = { ...defaultMixtapeOrderOptions }"
      >
        {{ t('mixtape.harmonicOrder.reset') }}
      </button>
    </div>
    <div
      class="presets"
      role="group"
      :aria-label="t('mixtape.harmonicOrder.presets')"
      @wheel.prevent="onPresetWheel"
      @keydown="onPresetsGroupKeydown"
    >
      <button
        v-for="preset in presets"
        :key="preset.id"
        type="button"
        :data-order-preset="preset.id"
        :aria-pressed="isPresetActive(preset)"
        @click="applyPreset(preset)"
      >
        {{ t('mixtape.harmonicOrder.preset_' + preset.id) }}
      </button>
    </div>
    <div
      class="presets"
      role="group"
      :aria-label="t('mixtape.harmonicOrder.energyArc.label')"
      @wheel.prevent="onEnergyArcWheel"
      @keydown="onPresetsGroupKeydown"
    >
      <BubbleBoxTrigger
        v-for="arc in energyArcs"
        :key="arc"
        tag="button"
        wrapper-tag="span"
        type="button"
        :data-order-energy-arc="arc"
        :aria-pressed="(options.energyArc ?? 'auto') === arc"
        :title="t('mixtape.harmonicOrder.energyArc.' + arc + 'Hint')"
        @click="setEnergyArc(arc)"
      >
        {{ t('mixtape.harmonicOrder.energyArc.' + arc) }}
      </BubbleBoxTrigger>
    </div>
    <div class="weights">
      <label v-for="key in keys" :key="key">
        <span class="weight-head">
          <span>{{ t('mixtape.harmonicOrder.' + key) }}</span>
          <span
            class="weight-value"
            @dblclick="resetWeight(key)"
            @wheel.prevent="wheelWeight(key, $event)"
            >{{ Math.round(options[key] * 100) }}%</span
          >
        </span>
        <input
          type="range"
          :autofocus="!inline && key === 'keyPriority'"
          :aria-label="t('mixtape.harmonicOrder.' + key)"
          :data-weight="key"
          min="0"
          max="100"
          step="5"
          :value="options[key] * 100"
          @input="changeWeight(key, $event)"
          @wheel.prevent="wheelWeight(key, $event)"
          @dblclick="resetWeight(key)"
          @keydown="onWeightKeydown(key, $event)"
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
  position: relative;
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
.order-options-trigger.is-modified::after {
  content: '';
  position: absolute;
  top: 2px;
  right: 2px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--studio-amber, var(--accent));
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
.panel-heading button:hover:enabled {
  color: var(--accent);
}
.panel-heading button:disabled {
  opacity: 0.45;
  cursor: default;
}
.presets {
  display: flex;
  gap: 4px;
  margin-top: 8px;
}
.presets > :deep(span) {
  flex: 1;
  min-width: 0;
}
.presets button {
  flex: 1;
  width: 100%;
  min-width: 0;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.presets button:hover,
.presets button:focus-visible {
  color: var(--text);
  border-color: var(--accent);
}
.presets button[aria-pressed='true'] {
  color: var(--accent);
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg));
}
.weight-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.weight-value {
  color: var(--text-weak);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: ns-resize;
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
