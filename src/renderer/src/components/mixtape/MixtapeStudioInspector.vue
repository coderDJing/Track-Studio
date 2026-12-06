<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { MixParamId } from '../../composables/mixtape/useMixtapeMixParamUi'
import type { StudioStemPreparation } from '../../composables/mixtape/mixtapeStudioStem'
import type { StudioTransitionPreset } from '../../composables/mixtape/clubCraftTransitionPresets'
import { studioTransitionEffects } from '@shared/mixtapeStudioTransitionFx'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import {
  studioStemParams,
  studioToneParams,
  type StudioTransitionCategory
} from '../../composables/mixtape/studioTransitionControls'

defineProps<{
  names: string
  audition: boolean
  param: MixParamId
  category: StudioTransitionCategory
  canPrevious: boolean
  canNext: boolean
  stemPreparation?: StudioStemPreparation
  presetBusy: boolean
  canUndoPreset: boolean
  canResetCurve: boolean
  effects?: StudioTransitionFxControls
  lengthOptions: Array<{ bars: number; reason?: 'current' | 'locked' | 'space' | 'curve' }>
}>()
const emit = defineEmits<{
  select: [param: MixParamId]
  category: [category: StudioTransitionCategory]
  preset: [preset: StudioTransitionPreset]
  undoPreset: []
  stemFade: []
  resetCurve: []
  navigate: [direction: -1 | 1]
  audition: []
  close: []
  resize: [bars: number]
  prepareStems: []
}>()
const { t } = useI18n()
const categories = [
  { id: 'curves', label: 'mixtape.studio.curveTone' },
  { id: 'stems', label: 'mixtape.studio.curveStems' },
  { id: 'effects', label: 'mixtape.studio.curveEffects' }
] as const
const stems = studioStemParams.map((id) => ({
  id,
  label: 'mixtape.studio.stemParam.' + id
}))
const tonePresets = ['crossfade', 'low', 'mid', 'high', 'bassSwap'] as const
const stemPresets = ['stemBlend'] as const
</script>

<template>
  <section class="studio-inspector" :aria-label="t('mixtape.studio.transitions')">
    <header class="studio-inspector-heading">
      <div class="studio-inspector-navigation">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="!canPrevious"
          :title="t(canPrevious ? 'mixtape.previousTransition' : 'mixtape.noPreviousTransition')"
          :aria-label="t('mixtape.previousTransition')"
          @click="emit('navigate', -1)"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m8 2-4 4 4 4" /></svg>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="!canNext"
          :title="t(canNext ? 'mixtape.nextTransition' : 'mixtape.noNextTransition')"
          :aria-label="t('mixtape.nextTransition')"
          @click="emit('navigate', 1)"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4" /></svg>
        </BubbleBoxTrigger>
      </div>
      <strong class="studio-inspector-names">{{ names }}</strong>
      <div
        class="studio-inspector-length"
        role="group"
        :aria-label="t('mixtape.transitionSize.label')"
      >
        <BubbleBoxTrigger
          v-for="option in lengthOptions"
          :key="option.bars"
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="
            option.reason && option.reason !== 'current'
              ? t('mixtape.transitionSize.' + option.reason)
              : ''
          "
          :aria-pressed="option.reason === 'current'"
          :disabled="!!option.reason"
          @click="emit('resize', option.bars)"
        >
          {{ t('mixtape.transitionSize.bars', { n: option.bars }) }}
        </BubbleBoxTrigger>
      </div>
      <BubbleBoxTrigger
        v-if="category !== 'effects'"
        tag="button"
        wrapper-tag="span"
        type="button"
        :disabled="!canResetCurve"
        :title="t('mixtape.audition.resetFadeHint')"
        @click="emit('resetCurve')"
      >
        {{ t('mixtape.studio.resetCurve') }}
      </BubbleBoxTrigger>
      <button
        type="button"
        class="studio-audition"
        :aria-pressed="audition"
        @click="emit('audition')"
      >
        {{ t('mixtape.audition.menu') }}
      </button>
      <button type="button" class="studio-close-transition" @click="emit('close')">
        {{ t('common.close') }}
      </button>
    </header>
    <div class="studio-inspector-body">
      <div
        class="studio-inspector-list studio-inspector-presets"
        role="group"
        :aria-label="t('mixtape.audition.presets')"
      >
        <div class="studio-presets-heading">
          <span>{{ t('mixtape.audition.presets') }}</span>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="studio-undo-preset"
            :disabled="!canUndoPreset"
            :title="
              t(canUndoPreset ? 'mixtape.studio.undoPresetHint' : 'mixtape.studio.undoPresetEmpty')
            "
            @click="emit('undoPreset')"
          >
            {{ t('mixtape.studio.undoPreset') }}
          </BubbleBoxTrigger>
        </div>
        <button
          v-for="preset in category === 'stems' ? stemPresets : tonePresets"
          :key="preset"
          :data-preset="preset"
          type="button"
          :disabled="presetBusy || (preset === 'stemBlend' && !!stemPreparation)"
          @click="emit('preset', preset)"
        >
          {{ t('mixtape.audition.' + preset) }}
        </button>
        <button
          v-if="category === 'stems'"
          type="button"
          data-preset="stemCrossfade"
          :disabled="presetBusy || !!stemPreparation"
          @click="emit('stemFade')"
        >
          {{ t('mixtape.audition.stemCrossfade', { stem: t('mixtape.laneNames.' + param) }) }}
        </button>
      </div>
      <div class="studio-inspector-list" role="group" :aria-label="t('mixtape.audition.curves')">
        <span>{{ t('mixtape.audition.curves') }}</span>
        <button
          v-for="item in categories"
          :key="item.id"
          type="button"
          :aria-pressed="category === item.id"
          @click="emit('category', item.id)"
        >
          {{ t(item.label) }}
        </button>
      </div>
      <div v-if="category === 'effects'" class="studio-inspector-options">
        <button
          v-for="effect in studioTransitionEffects"
          :key="effect"
          type="button"
          :aria-pressed="effects?.active.includes(effect) ?? false"
          :disabled="!effects || effects.busy"
          @click="effects?.toggle(effect)"
        >
          {{ t(`mixtape.studio.transitionEffects.${effect}`) }}
        </button>
      </div>
      <div v-else class="studio-inspector-options">
        <button
          v-for="option in category === 'stems' ? stems : studioToneParams"
          :key="option.id"
          type="button"
          :data-param="option.id"
          :aria-pressed="param === option.id"
          @click="emit('select', option.id)"
        >
          {{ t(option.label) }}
        </button>
      </div>
      <div class="studio-inspector-tools">
        <button
          v-if="stemPreparation"
          type="button"
          class="studio-prepare-stems"
          :disabled="stemPreparation.stage === 'preparing'"
          @click="emit('prepareStems')"
        >
          {{
            t('mixtape.studio.stems.' + stemPreparation.stage, { percent: stemPreparation.percent })
          }}
        </button>
        <slot v-else />
      </div>
    </div>
  </section>
</template>

<style scoped>
.studio-inspector {
  display: grid;
  gap: 5px;
  margin: 0 12px 6px;
  padding: 5px 6px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
}
.studio-inspector-heading,
.studio-inspector-navigation,
.studio-inspector-length {
  display: flex;
  align-items: center;
  gap: 4px;
}
.studio-inspector-names {
  flex: 0 1 auto;
  min-width: 0;
  padding: 0 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.studio-audition {
  margin-inline-start: auto;
}
.studio-inspector-navigation button:disabled {
  pointer-events: none;
}
.studio-inspector-navigation svg {
  display: block;
  width: 10px;
  height: 10px;
  stroke: currentColor;
  stroke-width: 1.3;
  fill: none;
}
.studio-inspector-body {
  display: grid;
  grid-template-columns: minmax(128px, 11%) minmax(104px, 10%) minmax(0, 1fr);
  grid-template-rows: 60px 34px;
  gap: 4px;
}
.studio-inspector-list {
  grid-row: span 2;
  display: grid;
  align-content: start;
  gap: 2px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
}
.studio-inspector-list > span,
.studio-presets-heading > span:first-child {
  padding-left: 4px;
  color: var(--text-secondary);
  font-size: 10px;
  line-height: 12px;
}
.studio-inspector-options {
  min-width: 0;
  display: flex;
  gap: 4px;
}
.studio-inspector-options button {
  flex: 0 1 144px;
  min-width: 0;
  white-space: normal;
}
.studio-inspector-tools {
  min-width: 0;
  display: flex;
  align-items: center;
  overflow-x: auto;
  overflow-y: hidden;
}
.studio-inspector-options button[data-param='drums'],
.studio-inspector-options button[data-param='volume'] {
  --studio-option-color: var(--studio-amber);
}
.studio-inspector-options button[data-param='bass'],
.studio-inspector-options button[data-param='low'] {
  --studio-option-color: var(--studio-deck-b);
}
.studio-inspector-options button[data-param='inst'],
.studio-inspector-options button[data-param='mid'] {
  --studio-option-color: var(--studio-deck-a);
}
.studio-inspector-options button[data-param='vocal'],
.studio-inspector-options button[data-param='high'] {
  --studio-option-color: var(--studio-sample);
}
.studio-inspector :deep(button) {
  min-height: 23px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.studio-inspector .studio-inspector-list button {
  min-height: 16px;
  padding: 0 4px;
  text-align: start;
  background: transparent;
  border-color: transparent;
}
.studio-inspector-presets {
  gap: 0;
  overflow-y: auto;
}
.studio-inspector .studio-inspector-presets button {
  min-height: 15px;
}
.studio-presets-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  line-height: 12px;
  white-space: nowrap;
}
.studio-inspector .studio-inspector-presets .studio-undo-preset {
  min-height: 13px;
  border-color: var(--border);
  background: var(--bg-elev);
  font-size: 10px;
  line-height: 11px;
}
.studio-inspector .studio-inspector-presets .studio-undo-preset:hover:enabled {
  background: var(--hover);
}
.studio-inspector button:hover:enabled {
  background: var(--hover);
}
.studio-inspector button[aria-pressed='true'] {
  border-color: var(--studio-option-color, var(--studio-amber));
  background: color-mix(
    in srgb,
    var(--studio-option-color, var(--studio-amber)) 22%,
    var(--bg-elev)
  );
}
.studio-inspector .studio-inspector-options button {
  border-top: 2px solid var(--studio-option-color, var(--border));
}
.studio-inspector button:disabled:not([aria-pressed='true']) {
  cursor: default;
  opacity: 0.48;
}
</style>
