<script setup lang="ts">
import { isExitEffect } from '@shared/mixtapeEchoOut'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeReviewFlag from './MixtapeReviewFlag.vue'
import type { TransitionReviews } from '@renderer/composables/mixtape/useTransitionReviews'
import MixtapeRhythmControls from './MixtapeRhythmControls.vue'
import type { useTransitionRhythm } from '@renderer/composables/mixtape/useTransitionRhythm'
import MixtapeTransitionCurves from './MixtapeTransitionCurves.vue'
import type { useMixtape } from '@renderer/composables/useMixtape'
import type { MixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'
import BaseSelect from '../BaseSelect.vue'
import type { useTransitionAudition } from '@renderer/composables/mixtape/useTransitionAudition'
import type {
  TransitionPreset,
  HandoffLane,
  HandoffStyle
} from '@renderer/composables/mixtape/transitionPresets'
const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  editor: MixtapeGainEnvelopeEditor
  reviews: TransitionReviews
  hasNextReview: boolean
  rhythm: ReturnType<typeof useTransitionRhythm>
  sizing: ReturnType<
    typeof import('@renderer/composables/mixtape/useTransitionResize').useTransitionResize
  >
  align: ReturnType<
    typeof import('@renderer/composables/mixtape/useDropAlignment').useDropAlignment
  >
  audition: ReturnType<typeof useTransitionAudition>
  stem: boolean
  disabled: boolean
}>()
const emit = defineEmits<{
  returnToOrder: []
  nextReview: []
  preset: [TransitionPreset]
  lane: [HandoffLane, HandoffStyle]
  findBacking: []
  glide: []
}>()
const { t } = useI18n()
const { session, ready, busy, changed, version, focusRange, close, choose } = props.audition
const curvesOpen = ref(false)
const rhythmOpen = ref(false)
const sizingOpen = ref(false)
const editingLane = ref<HandoffLane>()
const laneOptions = computed(() =>
  (props.stem ? ['drums', 'bass', 'inst', 'vocal'] : ['low', 'mid', 'high']).map((value) => ({
    value,
    label: t('mixtape.laneNames.' + value)
  }))
)
watch(
  () => session.value?.pair?.outgoing,
  () => {
    editingLane.value = undefined
  }
)
const sizeOptions = computed(() =>
  props.sizing.choices.value.map((choice) => ({
    value: choice.bars,
    label: t('mixtape.transitionSize.bars', { n: choice.bars }),
    disabled: 'reason' in choice,
    reason:
      'reason' in choice && choice.reason !== 'current'
        ? t('mixtape.transitionSize.' + choice.reason)
        : ''
  }))
)
const styles: HandoffStyle[] = ['cut', 'crossfade', 'twoBars', 'hold', 'off']
type MenuAction =
  TransitionPreset | 'laneStyle' | 'tempoGlide' | 'dropAlign' | 'findBacking' | 'resize' | 'rhythm'
const options = computed(() =>
  (
    [
      'crossfade',
      'cut',
      'echo',
      'roll',
      'brake',
      'reverb',
      ...(props.stem ? ['vocalEcho'] : []),
      'filter',
      ...(props.stem ? ['bass', 'drums', 'vocal', 'inst'] : ['low', 'mid', 'high'])
    ] as TransitionPreset[]
  )
    .filter((preset) =>
      preset === 'filter'
        ? !!session.value?.pair?.filterBar
        : isExitEffect(preset)
          ? props.audition.echoActive.value ||
            (session.value?.onBeat && !!session.value.pair?.echoBeatSec)
          : session.value?.onBeat || ['crossfade', 'low', 'mid', 'high'].includes(preset)
    )
    .map<{ value: MenuAction; label: string }>((value) => ({
      value,
      label: t(
        value === 'filter' && props.audition.filterActive.value
          ? 'mixtape.audition.removeFilter'
          : isExitEffect(value) && props.audition.echoActive.value === value
            ? 'mixtape.audition.removeExit'
            : 'mixtape.audition.' + value
      )
    }))
    .concat([
      { value: 'findBacking', label: t('mixtape.libraryFit.choosePoint') },
      { value: 'rhythm', label: t('mixtape.rhythmFx.label') },
      { value: 'resize', label: t('mixtape.transitionSize.label') },
      { value: 'laneStyle', label: t('mixtape.laneStyles') },
      { value: 'dropAlign', label: t('mixtape.dropAlign.preview') },
      { value: 'tempoGlide', label: t('mixtape.tempoGlide') }
    ])
)
function apply(value: unknown) {
  sizingOpen.value = value === 'resize'
  rhythmOpen.value = value === 'rhythm'
  if (value === 'resize' || value === 'rhythm') {
    editingLane.value = undefined
    return
  }
  if (value === 'findBacking') {
    emit('findBacking')
    return
  }
  if (value === 'dropAlign') {
    void props.align.preview()
    return
  }
  props.align.reset()
  if (value === 'tempoGlide') {
    emit('glide')
    return
  }
  if (value === 'laneStyle') {
    editingLane.value = props.stem ? 'drums' : 'low'
    return
  }
  editingLane.value = undefined
  const option = options.value.find((option) => option.value === value)
  if (
    option &&
    option.value !== 'rhythm' &&
    option.value !== 'resize' &&
    option.value !== 'dropAlign' &&
    option.value !== 'findBacking' &&
    option.value !== 'laneStyle' &&
    option.value !== 'tempoGlide'
  )
    emit('preset', option.value)
}
function stamp(sec: number) {
  const s = Math.floor(Math.abs(sec))
  return `${sec < 0 ? '−' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
</script>

<template>
  <MixtapeTransitionCurves
    v-if="curvesOpen && session?.pair"
    :pair="session.pair"
    v-bind="{ mix, editor, stem }"
    @edit-rhythm="
      (side) => {
        rhythm.side.value = side
        apply('rhythm')
      }
    "
    :disabled="disabled || !ready"
  />
  <MixtapeRhythmControls
    v-if="rhythmOpen && session?.pair"
    :rhythm="rhythm"
    :disabled="disabled || !ready"
  />
  <section
    v-if="session"
    class="transition-audition"
    :aria-label="t('mixtape.audition.menu')"
    @keydown.space.stop
  >
    <MixtapeReviewFlag
      :marked="reviews.has(session.trackIds)"
      :disabled="!reviews.ready.value || reviews.busy.value"
      :label="t(reviews.has(session.trackIds) ? 'mixtape.review.clear' : 'mixtape.review.mark')"
      @activate="reviews.toggle(session.trackIds)"
    />
    <div class="audition-context">
      <span class="audition-name">{{ t('mixtape.audition.label') }}</span>
      <span class="audition-tracks">{{ session.names.join(' → ') }}</span>
    </div>
    <bubbleBoxTrigger
      tag="button"
      type="button"
      class="audition-range"
      :title="t('mixtape.audition.focus')"
      :aria-label="t('mixtape.audition.focus')"
      @click="focusRange"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 4v8m12-8v8M3 8h10M5.5 5.5 3 8l2.5 2.5m5-5L13 8l-2.5 2.5" />
      </svg>
      {{ stamp(session.start) }} – {{ stamp(session.end) }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="hasNextReview"
      tag="button"
      type="button"
      class="audition-next-review"
      :title="t('mixtape.review.next')"
      :aria-label="t('mixtape.review.next')"
      @click="$emit('nextReview')"
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path
          d="M3 15V4c3-1.5 5 1.5 8 0v6c-3 1.5-5-1.5-8 0m8 1 4 3-4 3m5-6v6"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
        />
      </svg>
    </bubbleBoxTrigger>
    <button v-if="align.ready.value" type="button" @click="align.apply">
      {{ t('mixtape.dropAlign.apply') }}
    </button>
    <span v-if="align.busy.value" role="status">{{ t('mixtape.audition.preparing') }}</span>
    <span v-if="busy" class="audition-status" role="status">{{
      t(ready ? 'mixtape.audition.updating' : 'mixtape.audition.preparing')
    }}</span>
    <BaseSelect
      v-if="session.pair"
      :width="106"
      :model-value="null"
      :options="options"
      :placeholder="
        t(
          editingLane
            ? 'mixtape.laneStyles'
            : props.audition.filterActive.value
              ? 'mixtape.audition.filter'
              : props.audition.echoActive.value
                ? 'mixtape.audition.' + props.audition.echoActive.value
                : 'mixtape.audition.presets'
        )
      "
      :aria-label="t('mixtape.audition.presets')"
      :disabled="!ready || disabled"
      @update:model-value="apply"
    />
    <BaseSelect
      v-if="sizingOpen && session.pair"
      :width="112"
      :model-value="
        sizing.choices.value.find((c) => 'reason' in c && c.reason === 'current')?.bars ?? null
      "
      :placeholder="t('mixtape.transitionSize.label')"
      :aria-label="t('mixtape.transitionSize.label')"
      :disabled="disabled || !ready"
      :options="sizeOptions"
      @update:model-value="(value) => sizing.resize(Number(value))"
    >
      <template #option="{ option }">
        {{ option.label }}
        <small class="size-reason">{{
          sizeOptions.find((c) => c.value === option.value)?.reason
        }}</small>
      </template>
    </BaseSelect>
    <template v-if="editingLane && session.pair">
      <BaseSelect
        v-model="editingLane"
        :options="laneOptions"
        :width="82"
        :aria-label="t('mixtape.laneStyles')"
      />
      <BaseSelect
        :model-value="props.audition.laneStyle(editingLane)"
        :options="
          styles.map((value) => ({
            value,
            label: t('mixtape.laneStyle.' + (value === 'off' && !stem ? 'attenuate' : value))
          }))
        "
        :width="110"
        :disabled="!ready || disabled"
        :placeholder="t('mixtape.laneManual')"
        @update:model-value="
          (value) => {
            const style = styles.find((v) => v === value)
            if (editingLane && style) emit('lane', editingLane, style)
          }
        "
      />
    </template>
    <bubbleBoxTrigger
      v-if="session.pair"
      tag="button"
      type="button"
      class="audition-curves"
      :aria-pressed="curvesOpen"
      :title="t('mixtape.audition.curvesHint')"
      @click="curvesOpen = !curvesOpen"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor">
        <path d="M1 4h3c3 0 3 8 7 8h4M1 12h3c3 0 3-8 7-8h4" />
      </svg>
      {{ t('mixtape.audition.curves') }}
    </bubbleBoxTrigger>
    <div class="audition-versions" role="group" :aria-label="t('mixtape.audition.compare')">
      <bubbleBoxTrigger
        v-for="v in ['before', 'current'] as const"
        :key="v"
        wrapper-tag="span"
        tag="button"
        type="button"
        class="audition-version"
        :aria-pressed="version === v"
        :disabled="!ready || (v === 'before' && !changed)"
        :title="t('mixtape.audition.' + v + 'Hint')"
        @click="choose(v)"
      >
        <b aria-hidden="true">{{ v === 'before' ? 'A' : 'B' }}</b> {{ t('mixtape.audition.' + v) }}
      </bubbleBoxTrigger>
    </div>
    <bubbleBoxTrigger
      tag="button"
      type="button"
      class="audition-close"
      :title="session?.source === 'songOrder' ? t('mixtape.harmonicOrder.back') : t('common.close')"
      :aria-label="
        session?.source === 'songOrder' ? t('mixtape.harmonicOrder.back') : t('common.close')
      "
      @click="session?.source === 'songOrder' ? emit('returnToOrder') : close()"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          :d="session?.source === 'songOrder' ? 'M13 8H3m5-5L3 8l5 5' : 'm4.5 4.5 7 7m0-7-7 7'"
        />
      </svg>
    </bubbleBoxTrigger>
  </section>
</template>

<style scoped lang="scss">
.size-reason {
  display: block;
  font-size: 10px;
  font-weight: 400;
  color: var(--text-weak);
}

.transition-audition {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  flex: none;
  padding: 5px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    border: 0;
    color: inherit;
    background: transparent;
    font: inherit;
    cursor: pointer;
    border-radius: 4px;
  }
  button:hover:enabled {
    background: var(--hover);
  }
  button:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 1px;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  svg {
    width: 14px;
    height: 14px;
  }
}
.audition-close {
  height: 25px;
  width: 25px;
}
.audition-curves[aria-pressed='true'] {
  background: var(--mixtape-control-chip-bg-strong);
}
.audition-context {
  display: grid;
  gap: 1px;
  min-width: 0;
  flex: 1;
  line-height: 1.25;
}
.audition-name {
  font-weight: 600;
  white-space: nowrap;
}
.audition-range,
.audition-close {
  color: var(--text-weak) !important;
}
.audition-range {
  height: 24px;
  font-variant-numeric: tabular-nums !important;
  white-space: nowrap;
}
.audition-range svg,
.audition-close svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.35;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.audition-tracks {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--text-weak);
}
.audition-status {
  color: var(--text-weak);
  font-size: 11px;
  white-space: nowrap;
}
.transition-audition :deep(.base-select) {
  flex: none;
  width: max-content;
  min-width: 82px;
  height: 24px;
  font-size: 11px;
}
.audition-versions {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-left: 8px;
  border-left: 1px solid var(--border);
}
.audition-version {
  height: 24px;
  padding: 0 7px;
  white-space: nowrap;
}
.audition-version b {
  font-size: 10px;
  font-weight: 650;
  opacity: 0.66;
}
.audition-version[aria-pressed='true'] {
  background: var(--mixtape-control-chip-bg);
  box-shadow: inset 0 0 0 1px var(--border);
}
@media (max-width: 720px) {
  .transition-audition {
    gap: 4px;
    padding-inline: 5px;
  }
  .audition-tracks {
    font-size: 10px;
  }
  .audition-status {
    font-size: 10px;
  }
}
@media (max-width: 800px) {
  .transition-audition {
    flex-wrap: wrap;
  }
  .audition-curves[aria-pressed='true'] {
    background: var(--mixtape-control-chip-bg-strong);
  }
  .audition-context {
    min-width: 76px;
  }
  .audition-versions {
    padding-left: 4px;
  }
}
</style>
