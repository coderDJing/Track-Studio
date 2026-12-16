<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { studioFxGroups, studioTransitionEffects } from '@shared/mixtapeStudioTransitionFx'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import type { MixtapeGainEnvelopeEditor } from '../../composables/mixtape/useGainEnvelopeEditor'
import { studioToneParams } from '../../composables/mixtape/studioTransitionControls'
import {
  strengths,
  swapGaps,
  lastSwapBeat,
  withSwapGap,
  type BandFade
} from '../../composables/mixtape/studioHandoffStyle'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  studio: ReturnType<typeof useMixtapeStudioUi>
  editor: MixtapeGainEnvelopeEditor
  disabled: boolean
  stem: boolean
}>()
const { t } = useI18n()
const { studio, editor } = props
const fx = studio.transitionEffects
const model = studio.handoff
const lanes = computed(() => studioToneParams.filter((lane) => !props.stem || lane.id === 'volume'))
const lane = computed(
  () => lanes.value.find((l) => l.id === studio.selectedMixParam.value)?.id ?? 'volume'
)
const effects = computed(() => studio.studioCategory.value === 'effects' && fx.value)
const parameter = computed(() => (effects.value ? 'effects' : lane.value))
const shapes = ['fadeOut', 'crossfade', 'fadeIn'] as const
const tools = ['edit', 'line', 'range', 'curve'] as const
const preferred = ref<BandFade>()
const fades = computed(() => model.value?.bandFades(lane.value))
const swap = computed(() => studio.activeSwap.value?.timing)
const active = computed(() => {
  if (swap.value) return 'swap'
  if (preferred.value && fades.value?.[preferred.value]) return preferred.value
  return fades.value?.crossfade ? 'crossfade' : shapes.find((s) => fades.value?.[s])
})
const depth = computed(() =>
  active.value && active.value !== 'swap' ? fades.value?.[active.value] : undefined
)
const mixDraft = ref<number>()
const effectEnabled = computed(() => fx.value?.active.includes(fx.value.selected))
const range = computed(() => fx.value?.ranges[fx.value.selected] ?? { start: 0, end: 1 })
const wet = computed(() => mixDraft.value ?? Math.round((range.value.mix ?? 1) * 100))
watch([parameter, () => fx.value?.selected], () => {
  preferred.value = undefined
  mixDraft.value = undefined
})
function chooseLane(value: string) {
  if (value === 'effects') studio.selectStudioCategory('effects')
  else studio.selectStudioCurve(lanes.value.find((l) => l.id === value)?.id ?? 'volume')
}
function applyCoverShape(value: string) {
  if (value === 'swap') {
    void studio.applySwap(lane.value)
    return
  }
  if (value === 'manual') {
    editor.setEnvelopeTool('line')
    return
  }
  const shape = shapes.find((s) => s === value)
  if (!shape) return
  const amount = depth.value ?? 100
  preferred.value = shape
  if (!fades.value?.[shape]) void studio.applyBand(lane.value, shape, amount)
}
function shapeChange(field: HTMLSelectElement) {
  const value = field.value
  field.value = active.value ?? ''
  applyCoverShape(value)
}
function stepList<T>(list: readonly T[], current: T, event: WheelEvent): T | undefined {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta || list.length < 2) return undefined
  const idx = list.indexOf(current)
  const next =
    list[Math.max(0, Math.min(list.length - 1, (idx < 0 ? 0 : idx) + (delta > 0 ? 1 : -1)))]
  return next !== current ? next : undefined
}
function wheelCoverParam(event: WheelEvent) {
  const opts = [...lanes.value.map((l) => l.id), ...(fx.value ? ['effects'] : [])]
  const next = stepList(opts, parameter.value, event)
  if (next) chooseLane(next)
}
function wheelCoverFx(event: WheelEvent) {
  if (!fx.value) return
  const next = stepList(studioTransitionEffects, fx.value.selected, event)
  if (next) effectChange(next)
}
function wheelCoverWet(event: WheelEvent) {
  if (props.disabled || !fx.value || fx.value.busy || !effectEnabled.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const step = event.shiftKey ? 1 : 5
  const next = Math.max(0, Math.min(100, wet.value + (delta < 0 ? step : -step)))
  if (next !== wet.value) saveWet(next)
}
function wheelCoverShape(event: WheelEvent) {
  if (props.disabled) return
  const opts = [...shapes, 'swap'] as const
  const cur = (
    active.value && opts.includes(active.value as (typeof opts)[number]) ? active.value : shapes[0]
  ) as (typeof opts)[number]
  const next = stepList(opts, cur, event)
  if (next) applyCoverShape(next)
}
function wheelCoverDepth(event: WheelEvent) {
  if (props.disabled || !active.value) return
  const rawList = swap.value
    ? swapGaps.filter((n) => !(n > 0 && n >= lastSwapBeat(model.value?.beats ?? 0)))
    : strengths
  const current = (swap.value?.gap ?? depth.value ?? rawList[0]) as number
  const next = stepList(rawList as readonly number[], current, event)
  if (next !== undefined) amountChange(next)
}
function wheelCoverTool(event: WheelEvent) {
  if (props.disabled) return
  const next = stepList(tools, editor.envelopeTool.value, event)
  if (next) toolChange(next)
}
function amountChange(value: number) {
  if (swap.value) {
    const gap = swapGaps.find((n) => n === value)
    if (gap !== undefined) void studio.applySwap(lane.value, withSwapGap(swap.value.beat, gap))
  } else {
    const s = strengths.find((n) => n === value)
    if (s && active.value && active.value !== 'swap')
      void studio.applyBand(lane.value, active.value, s)
  }
}
function effectChange(value: string) {
  const effect = studioTransitionEffects.find((e) => e === value)
  if (effect) fx.value?.select(effect)
}
function saveWet(value: number) {
  const target = fx.value
  if (target && effectEnabled.value && !props.disabled && !target.busy)
    target.setRange(target.selected, { ...range.value, mix: value / 100 })
  mixDraft.value = undefined
}
function toolChange(value: string) {
  const tool = tools.find((k) => k === value)
  if (tool) editor.setEnvelopeTool(tool)
}
function onCoverWetKeydown(event: KeyboardEvent) {
  if (props.disabled || !fx.value || fx.value.busy || !effectEnabled.value) return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || (!event.shiftKey && (event.key === '0' || event.code === 'KeyR'))) {
    event.preventDefault()
    saveWet(100)
  } else if (!event.shiftKey && !event.repeat && event.code === 'KeyM') {
    event.preventDefault()
    saveWet(wet.value === 0 ? 100 : 0)
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    const next = Math.max(0, Math.min(100, wet.value + (event.key === 'PageUp' ? 20 : -20)))
    if (next !== wet.value) saveWet(next)
  }
}
function onCoverKeydown(event: KeyboardEvent) {
  if (
    props.disabled ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  if (event.target instanceof HTMLElement && event.target.closest('select, input, textarea')) return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    const opts = [...lanes.value.map((l) => l.id), ...(fx.value ? ['effects'] : [])]
    if (opts.length < 2) return
    const idx = Math.max(0, opts.indexOf(parameter.value))
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const next = opts[(idx + dir + opts.length) % opts.length]
    if (next && next !== parameter.value) {
      event.preventDefault()
      chooseLane(next)
    }
  } else if (!effects.value && /^[1-4]$/.test(event.key)) {
    event.preventDefault()
    toolChange(tools[Number(event.key) - 1])
  } else if (effects.value && fx.value && !fx.value.busy && event.code === 'KeyP') {
    event.preventDefault()
    fx.value.toggle(fx.value.selected)
  }
}
</script>
<template>
  <div class="cover-automation" tabindex="-1" @keydown="onCoverKeydown">
    <select
      data-cover-param
      :value="parameter"
      :aria-label="t('mixtape.studio.coverEditLane')"
      @change="chooseLane(($event.target as HTMLSelectElement).value)"
      @wheel.prevent="wheelCoverParam"
    >
      <option v-for="option in lanes" :key="option.id" :value="option.id">
        {{ t(option.label) }}
      </option>
      <option v-if="fx" value="effects">
        {{ t('mixtape.studio.curveEffects') }}{{ fx.active.length ? ' · ' + fx.active.length : '' }}
      </option>
    </select>
    <template v-if="effects && fx">
      <BubbleBoxTrigger tag="span" :title="t('mixtape.studio.transitionEffects.' + fx.selected)">
        <select
          data-cover-fx
          :value="fx.selected"
          :aria-label="t('mixtape.studio.curveEffects')"
          @change="effectChange(($event.target as HTMLSelectElement).value)"
          @wheel.prevent="wheelCoverFx"
        >
          <optgroup
            v-for="(items, id) in studioFxGroups"
            :key="id"
            :label="t('mixtape.studio.fxBank.' + id)"
          >
            <option v-for="effect in items" :key="effect" :value="effect">
              {{ fx.active.includes(effect) ? '✓ ' : ''
              }}{{ t('mixtape.studio.transitionEffects.' + effect) }}
            </option>
          </optgroup>
        </select>
      </BubbleBoxTrigger>
      <button
        type="button"
        data-cover-toggle-fx
        :disabled="disabled || fx.busy"
        @click="fx.toggle(fx.selected)"
      >
        {{ t(effectEnabled ? 'mixtape.studio.coverFxRemove' : 'mixtape.studio.coverFxAdd') }}
      </button>
      <label v-if="effectEnabled"
        >{{ t('mixtape.studio.fxMix') }}
        <input
          data-cover-wet
          type="range"
          min="0"
          max="100"
          step="1"
          :value="wet"
          :aria-valuetext="wet + '%'"
          :disabled="disabled || fx.busy"
          @input="mixDraft = ($event.target as HTMLInputElement).valueAsNumber"
          @change="saveWet(($event.target as HTMLInputElement).valueAsNumber)"
          @pointercancel="mixDraft = undefined"
          @wheel.prevent="wheelCoverWet"
          @dblclick="saveWet(100)"
          @keydown="onCoverWetKeydown"
        />
        <output @wheel.prevent="wheelCoverWet" @dblclick="saveWet(100)">{{ wet }}%</output>
      </label>
    </template>
    <template v-else>
      <select
        data-cover-shape
        :value="active ?? ''"
        :aria-label="t('mixtape.studio.precision.bandFades')"
        :disabled="disabled"
        @change="shapeChange($event.target as HTMLSelectElement)"
        @wheel.prevent="wheelCoverShape"
      >
        <option disabled value="">{{ t('mixtape.studio.handoff.custom') }}</option>
        <option v-for="shape in shapes" :key="shape" :value="shape">
          {{ t('mixtape.studio.precision.' + shape) }}
        </option>
        <option value="swap">{{ t('mixtape.studio.swapAction') }}</option>
        <option value="manual">{{ t('mixtape.studio.coverDraw') }}</option>
      </select>
      <label v-if="active">
        <span>{{ t(swap ? 'mixtape.studio.swapSpace' : 'mixtape.studio.handoff.strength') }}</span>
        <select
          data-cover-depth
          :value="swap?.gap ?? depth"
          :disabled="disabled"
          @change="amountChange(Number(($event.target as HTMLSelectElement).value))"
          @wheel.prevent="wheelCoverDepth"
        >
          <option
            v-for="n in swap ? swapGaps : strengths"
            :key="n"
            :value="n"
            :disabled="!!swap && n > 0 && n >= lastSwapBeat(model?.beats ?? 0)"
          >
            {{ swap ? t('mixtape.studio.precision.beats', { n }) : n + '%' }}
          </option>
        </select>
      </label>
      <BubbleBoxTrigger tag="span" :title="t('mixtape.studio.coverDrawHint')">
        <select
          data-cover-tool
          :value="editor.envelopeTool.value"
          :disabled="disabled"
          :aria-label="t('mixtape.envelopeTools')"
          @change="toolChange(($event.target as HTMLSelectElement).value)"
          @wheel.prevent="wheelCoverTool"
        >
          <option v-for="tool in tools" :key="tool" :value="tool">
            {{ t('mixtape.envelopeTool_' + tool) }}
          </option>
        </select>
      </BubbleBoxTrigger>
    </template>
  </div>
</template>
<style scoped>
.cover-automation,
label {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
button,
select {
  height: 24px;
  max-width: 17ch;
  color: var(--text);
  font: inherit;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  cursor: pointer;
}
button:enabled:hover {
  background: var(--bg-hover);
}
input {
  width: clamp(58px, 8vw, 116px);
  accent-color: var(--studio-transition);
  margin: 0;
}
output {
  font-variant-numeric: tabular-nums;
  min-width: 4ch;
}
:disabled {
  cursor: default;
  opacity: 0.5;
}
:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: 1px;
}
@media (max-width: 800px) {
  label span {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
  }
  select {
    max-width: 13ch;
  }
  [data-cover-fx] {
    max-width: 16ch;
  }
}
</style>
