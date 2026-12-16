<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@renderer/utils/translate'
import {
  fxLibraryItems,
  readFxLibrary,
  type FxLibraryItem
} from '../../composables/mixtape/studioFxLibrary'
import { useStudioFxFavorites } from '../../composables/mixtape/useStudioFxFavorites'
import { readPersonalPresets } from '../../composables/mixtape/studioPersonalPresets'
import { studioMixStyles } from '../../composables/mixtape/studioMixStyle'
import {
  mixFxBars,
  mixPresetBars,
  type StudioMixSettings
} from '../../composables/mixtape/studioMixPoints'
import BaseSelect from '../BaseSelect.vue'
import MixtapeFxPresetCurve from './MixtapeFxPresetCurve.vue'

const props = defineProps<{ busy: boolean }>()
const mix = defineModel<StudioMixSettings>({ required: true })
const tr = (key: string) => t('mixtape.studio.' + key)
const curves = readPersonalPresets()
const personal = curves.items.map((item) => item.preset)
const library = readFxLibrary()
const { favorites, lengths } = useStudioFxFavorites()
const fx = fxLibraryItems(library.items, favorites.value, lengths.value, (key) => key).sort(
  (a, b) => Number(a.effect === 'scratch') - Number(b.effect === 'scratch')
)
// Defaults contain a copy. Renaming or removing a library item should not
// silently change an already selected transition.
const indexOf = <T,>(list: T[], item: T) =>
  list.findIndex((value) => JSON.stringify(value) === JSON.stringify(item))
if (mix.value.personal && indexOf(personal, mix.value.personal) < 0)
  personal.unshift(mix.value.personal)
if (mix.value.fx && indexOf(fx, mix.value.fx) < 0) fx.unshift(mix.value.fx)

const curveOptions = computed(() => [
  ...studioMixStyles.map((value) => ({ value, label: tr('handoff.' + value) })),
  ...personal.map((p, value) => ({
    value,
    label: (p.stems ? tr('presetStems') : tr('personalPresets')) + ' · ' + p.name
  }))
])
const curveValue = computed(() =>
  mix.value.personal ? indexOf(personal, mix.value.personal) : mix.value.style
)
function changeCurve(value: unknown) {
  const style = studioMixStyles.find((v) => v === value)
  if (style) mix.value = { ...mix.value, style, personal: undefined, usePersonalFx: false }
  else if (typeof value === 'number' && personal[value]) {
    const preset = personal[value]
    const next = {
      ...mix.value,
      personal: preset,
      usePersonalFx: !!preset.fx,
      fx: preset.fx ? undefined : mix.value.fx
    }
    mix.value = { ...next, useFxLength: !!mixPresetBars(next) }
  }
}

function label(item: FxLibraryItem) {
  const name = item.source === 'saved' ? item.name : tr(item.name)
  return (
    (item.source === 'favorite' ? '★ ' : '') + tr('transitionEffects.' + item.effect) + ' · ' + name
  )
}
const bundled = computed(() => mix.value.personal?.fx)
const bundleName = computed(() =>
  [
    bundled.value?.keyChange
      ? tr(bundled.value.keyChange.mode === 'swap' ? 'keySwap' : 'keyManual')
      : '',
    ...(bundled.value?.effects.map((effect) => tr('transitionEffects.' + effect)) ?? [])
  ]
    .filter(Boolean)
    .join(' + ')
)
const effectOptions = computed(() => [
  ...(bundled.value ? [{ value: -2, label: tr('presetBundle') + ' · ' + bundleName.value }] : []),
  { value: -1, label: tr('autoMixDry') },
  ...fx.map((item, value) => ({ value, label: label(item) }))
])
const effectValue = computed(() =>
  mix.value.usePersonalFx && bundled.value ? -2 : mix.value.fx ? indexOf(fx, mix.value.fx) : -1
)
function changeFx(value: unknown) {
  if (typeof value !== 'number') return
  mix.value = {
    ...mix.value,
    fx: fx[value],
    usePersonalFx: value === -2,
    useFxLength: value === -2 ? !!mix.value.personal?.bars : !!mixFxBars(fx[value])
  }
}
function onCurveWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const list = curveOptions.value
  const idx = list.findIndex((opt) => opt.value === curveValue.value)
  if (idx < 0) return
  const next = list[Math.max(0, Math.min(list.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next.value !== curveValue.value) changeCurve(next.value)
}
function onFxWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const list = effectOptions.value
  const idx = list.findIndex((opt) => opt.value === effectValue.value)
  if (idx < 0) return
  const next = list[Math.max(0, Math.min(list.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next.value !== effectValue.value) changeFx(next.value)
}
function resetCurve() {
  if (props.busy) return
  const def = studioMixStyles[0]
  if (def && curveValue.value !== def) changeCurve(def)
}
function resetFx() {
  if (props.busy || effectValue.value === -1) return
  changeFx(-1)
}
function onPickerResetKeydown(event: KeyboardEvent, kind: 'curve' | 'fx') {
  if (props.busy || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.target instanceof Element && event.target.closest('input, textarea')) return
  if (
    event.key === 'Home' ||
    event.key === '0' ||
    (!event.shiftKey && !event.repeat && event.code === 'KeyR')
  ) {
    event.preventDefault()
    if (kind === 'curve') resetCurve()
    else resetFx()
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    if (kind === 'curve') {
      const list = curveOptions.value
      const idx = list.findIndex((opt) => opt.value === curveValue.value)
      const next = list[idx + dir]
      if (idx >= 0 && next) {
        event.preventDefault()
        changeCurve(next.value)
      }
    } else {
      const list = effectOptions.value
      const idx = list.findIndex((opt) => opt.value === effectValue.value)
      const next = list[idx + dir]
      if (idx >= 0 && next) {
        event.preventDefault()
        changeFx(next.value)
      }
    }
  }
}
</script>
<template>
  <div class="summary">
    <div
      class="picker"
      @wheel.prevent="onCurveWheel"
      @keydown="onPickerResetKeydown($event, 'curve')"
    >
      <span @dblclick="resetCurve">{{ tr('handoff.method') }}</span>
      <BaseSelect
        :model-value="curveValue"
        data-mix-style
        :options="curveOptions"
        :aria-label="tr('handoff.method')"
        :disabled="busy"
        width="100%"
        :dropdown-min-width="185"
        @update:model-value="changeCurve"
      />
    </div>
    <div class="picker" @wheel.prevent="onFxWheel" @keydown="onPickerResetKeydown($event, 'fx')">
      <span @dblclick="resetFx">{{ tr('autoMixFx') }}</span>
      <BaseSelect
        :model-value="effectValue"
        data-mix-fx
        :options="effectOptions"
        :aria-label="tr('autoMixFx')"
        :disabled="busy"
        width="100%"
        :dropdown-min-width="285"
        @update:model-value="changeFx"
      >
        <template #option="{ option }">
          <div class="fx-option">
            <span>{{ option.label }}</span>
            <template v-if="typeof option.value === 'number' && fx[option.value]">
              <small>{{
                t('mixtape.studio.fxLibraryBeat', { n: Number(fx[option.value].beats.toFixed(2)) })
              }}</small>
              <MixtapeFxPresetCurve
                class="curve"
                :effect="fx[option.value].effect"
                :range="fx[option.value].range"
                :beats="fx[option.value].beats"
              />
            </template>
          </div>
        </template>
      </BaseSelect>
      <MixtapeFxPresetCurve
        v-if="mix.fx"
        class="curve"
        :effect="mix.fx.effect"
        :range="mix.fx.range"
        :beats="mix.fx.beats"
      />
    </div>
  </div>
  <p v-if="curves.failed || library.errors.length" role="alert">{{ tr('autoMixLibraryError') }}</p>
</template>
<style scoped>
.summary {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  gap: 6px 14px;
  margin: 10px 0;
}
.picker,
.fx-option {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
}
.picker > span {
  color: var(--text-secondary);
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}
.picker > span:hover {
  color: var(--text);
}
.picker :deep(.base-select) {
  height: 28px;
  min-width: 0;
  flex: 1;
  box-sizing: border-box;
}
.fx-option span {
  flex: 1;
}
.fx-option small {
  white-space: nowrap;
}
.curve {
  --studio-amber: var(--accent);
  --studio-sample: var(--text-secondary);
  --studio-transition: var(--text);
  width: 55px;
  height: 23px;
  flex: none;
  background: var(--waveform-bg);
}
@container (max-width:560px) {
  .summary {
    grid-template-columns: minmax(0, 1fr);
  }
  .picker > span {
    min-width: 6em;
  }
}
</style>
