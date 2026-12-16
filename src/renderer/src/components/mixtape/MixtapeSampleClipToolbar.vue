<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseSelect, { type SelectOption } from '@renderer/components/BaseSelect.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import {
  DEFAULT_INPUT_DUCK_DB,
  SAMPLE_GAIN_MAX_DB,
  SAMPLE_GAIN_MIN_DB,
  STUDIO_INPUT_LANE,
  type MixtapeSampleClip,
  type SampleCurve
} from '@shared/mixtapeSampleClips'
import type { MixtapeTrack } from '@renderer/composables/mixtape/types'
import {
  SAMPLE_CURVE_BANDS as sampleCurveBands,
  stepSampleClipGainDb,
  stepSampleCurveChannel,
  stepSampleLoopQuantizeBpm
} from '../../composables/mixtape/sampleClipDragMath'
import { DUCK_DB_STEPS, stepSampleDuckDb } from '../../composables/mixtape/studioDockSamples'
import { quantizeSample } from '../../composables/mixtape/studioSampleQuantize'
import type { SampleView } from '../../composables/mixtape/studioSampleViews'
import MixtapeBackingSwapControl from './MixtapeBackingSwapControl.vue'
import MixtapeSamplePitch from './MixtapeSamplePitch.vue'
import MixtapeSampleViews from './MixtapeSampleViews.vue'
import MixtapeVocalEndingControl from './MixtapeVocalEndingControl.vue'

const props = defineProps<{
  clip: MixtapeSampleClip
  track?: MixtapeTrack
  lane: number
  clipWidthPx: number
  busy: boolean
  renderingSwap: boolean
  swapError: boolean
  canToggleLink: boolean
  linkHint: string
  editingVolume: SampleCurve | ''
  sampleViews: Map<string, SampleView>
  formatKey: (track: MixtapeTrack) => string
}>()

const emit = defineEmits<{
  update: [clip: MixtapeSampleClip]
  'update:editingVolume': [value: SampleCurve | '']
  moveBackingSwap: [beat: number | null]
  toggleFollow: []
  autoFit: []
  remove: [event: MouseEvent]
}>()

const { t } = useI18n()

const sampleCurveOptions = computed<SelectOption[]>(() => [
  {
    value: '',
    label: t(props.editingVolume ? 'mixtape.sampleCurve.close' : 'mixtape.sampleCurve.label')
  },
  ...sampleCurveBands.map((band) => ({
    value: band,
    label: t('mixtape.sampleCurve.' + band)
  }))
])

function handleSampleCurveChange(value: string | number | boolean | null | undefined) {
  if (value === '') {
    emit('update:editingVolume', '')
    return
  }
  if (typeof value === 'string' && (sampleCurveBands as readonly string[]).includes(value)) {
    emit('update:editingVolume', value as SampleCurve)
  }
}

function wheelSampleCurve(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  emit('update:editingVolume', stepSampleCurveChannel(props.editingVolume, delta > 0 ? 1 : -1))
}

function setVocalEnding(enabled: boolean) {
  const media = props.clip.externalSource
  const ending = media?.vocalEnding
  if (!media || !ending || props.busy || ending.enabled === enabled) return
  emit('update', {
    ...props.clip,
    externalSource: {
      ...media,
      filePath: enabled ? ending.joinedPath : ending.originalPath,
      vocalEnding: { ...ending, enabled }
    }
  })
}

function setGain(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const value = input.valueAsNumber
  const gainDb = Number.isFinite(value)
    ? Math.max(SAMPLE_GAIN_MIN_DB, Math.min(SAMPLE_GAIN_MAX_DB, value))
    : props.clip.gainDb
  input.value = String(gainDb)
  emit('update', { ...props.clip, gainDb })
}

function wheelGain(event: WheelEvent) {
  if (props.busy || !event.deltaY) return
  const step = event.shiftKey ? 0.5 : 1
  const next = stepSampleClipGainDb(props.clip.gainDb, event.deltaY < 0 ? step : -step)
  if (next !== props.clip.gainDb) emit('update', { ...props.clip, gainDb: next })
}

function resetGain() {
  if (props.busy || props.clip.gainDb === 0) return
  emit('update', { ...props.clip, gainDb: 0 })
}

function onGainInputKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Home') {
    event.preventDefault()
    resetGain()
  }
}

function changeLoopTempo(event: Event) {
  const field = event.target as HTMLInputElement
  const before = props.clip.externalSource?.quantizeBpm
  if (!before) return
  const result = quantizeSample(props.clip, field.valueAsNumber)
  if (result && !props.busy) emit('update', result)
  else field.value = String(before)
}

function wheelLoopTempo(event: WheelEvent) {
  const before = props.clip.externalSource?.quantizeBpm
  if (!before || props.busy || !event.deltaY) return
  const step = event.shiftKey ? 0.1 : 1
  const next = stepSampleLoopQuantizeBpm(before, event.deltaY < 0 ? step : -step)
  const result = quantizeSample(props.clip, next)
  if (result) emit('update', result)
}

function onLoopTempoKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Enter') {
    ;(event.target as HTMLInputElement | null)?.blur()
  }
}

const currentDuckDb = computed(() => props.clip.duckDb ?? DEFAULT_INPUT_DUCK_DB)

function changeDuck(event: Event) {
  if (props.busy || props.lane !== STUDIO_INPUT_LANE) return
  emit('update', {
    ...props.clip,
    duckDb: Number((event.target as HTMLSelectElement).value)
  })
}

function wheelDuck(event: WheelEvent) {
  if (props.busy || props.lane !== STUDIO_INPUT_LANE || !event.deltaY) return
  const next = stepSampleDuckDb(currentDuckDb.value, event.deltaY > 0 ? 1 : -1)
  if (next !== null) emit('update', { ...props.clip, duckDb: next })
}

function toggleDuckDefault() {
  if (props.busy || props.lane !== STUDIO_INPUT_LANE) return
  emit('update', {
    ...props.clip,
    duckDb: currentDuckDb.value > 0 ? 0 : DEFAULT_INPUT_DUCK_DB
  })
}
</script>

<template>
  <div class="sample-clip__options" @pointerdown.stop>
    <MixtapeSampleViews
      v-if="clip.kind === 'full' && (clipWidthPx < 164 || editingVolume)"
      :id="clip.id"
      :views="sampleViews"
    />
    <MixtapeSamplePitch
      v-if="clipWidthPx < 118 || editingVolume"
      :clip="clip"
      :track="track"
      :busy="busy"
      :format-key="formatKey"
      @change="emit('update', $event)"
    />
    <label v-if="clip.externalSource?.quantizeBpm" class="sample-clip__gain sample-native-bpm">
      {{ t('mixtape.studio.nativeSampleBpm') }}
      <input
        type="number"
        min="20"
        max="400"
        step="0.01"
        :value="Number(clip.externalSource.quantizeBpm.toFixed(2))"
        :disabled="busy"
        @keydown="onLoopTempoKeydown"
        @wheel.prevent="wheelLoopTempo"
        @change="changeLoopTempo"
      />
    </label>
    <MixtapeVocalEndingControl
      v-if="clip.externalSource?.vocalEnding"
      :enabled="clip.externalSource.vocalEnding.enabled"
      :busy="busy"
      @change="setVocalEnding"
    />
    <MixtapeBackingSwapControl
      v-if="clip.externalSource?.backingSwap"
      :beats="clip.externalSource.backingSwap.beats"
      :split-bass="!!clip.externalSource.backingSwap.bass"
      :beat="clip.externalSource.backingSwap.beat"
      :busy="busy || renderingSwap"
      @change="emit('moveBackingSwap', $event)"
    />
    <span v-if="swapError" role="status">{{ t('mixtape.libraryFit.swapError') }}</span>
    <BubbleBoxTrigger
      wrapper-tag="span"
      tag="button"
      type="button"
      class="sample-clip__link"
      data-sample-clip-autofit
      :disabled="busy"
      shortcut="A"
      :aria-label="t('mixtape.studio.voiceoverAutoFitHint')"
      :title="t('mixtape.studio.voiceoverAutoFitHint')"
      @click.stop="emit('autoFit')"
      >⇄</BubbleBoxTrigger
    >
    <label
      v-if="lane === STUDIO_INPUT_LANE"
      class="sample-clip__duck"
      @dblclick.stop.prevent="toggleDuckDefault"
    >
      {{ t('mixtape.studio.inputDuck') }}
      <select
        :value="currentDuckDb"
        :disabled="busy"
        @change="changeDuck"
        @wheel.prevent="wheelDuck"
        @keydown.stop
      >
        <option v-for="db in DUCK_DB_STEPS" :key="db" :value="db">
          {{ db === 0 ? t('mixtape.studio.inputDuckOff') : '−' + db + ' dB' }}
        </option>
      </select>
    </label>
    <BubbleBoxTrigger
      v-if="canToggleLink"
      wrapper-tag="span"
      tag="button"
      type="button"
      class="sample-clip__link"
      :aria-disabled="busy"
      shortcut="L"
      :aria-pressed="clip.followOffsetSec !== undefined"
      :aria-label="linkHint"
      :title="linkHint"
      @click.stop="emit('toggleFollow')"
      ><svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="m6.5 9.5 3-3m-4.4 1.7-1.2 1.2a2.5 2.5 0 0 0 3.5 3.5l2.2-2.2m1.3-2.9 1.2-1.2a2.5 2.5 0 0 0-3.5-3.5L6.4 5.3"
        /></svg
    ></BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="span"
      :title="t('mixtape.sampleVolume.hint')"
      @wheel.stop.prevent="wheelSampleCurve"
    >
      <BaseSelect
        class="sample-volume-toggle"
        size="compact"
        width="auto"
        :dropdown-min-width="108"
        :show-bubble="false"
        :model-value="editingVolume"
        :options="sampleCurveOptions"
        :aria-label="t('mixtape.sampleCurve.label')"
        @update:model-value="handleSampleCurveChange"
        @keydown.stop
      />
    </BubbleBoxTrigger>
    <label class="sample-clip__gain">
      {{ t('mixtape.mixParamVolume') }}
      <input
        type="number"
        :min="SAMPLE_GAIN_MIN_DB"
        :max="SAMPLE_GAIN_MAX_DB"
        step="0.5"
        :value="clip.gainDb"
        :disabled="busy"
        @change="setGain"
        @wheel.prevent="wheelGain"
        @dblclick.prevent="resetGain"
        @keydown="onGainInputKeydown"
      />
      dB
    </label>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="sample-clip__delete"
      :title="t('mixtape.sampleRemove')"
      shortcut="Del"
      :aria-label="t('mixtape.sampleRemove')"
      :disabled="busy"
      @click.stop="emit('remove', $event)"
      >×</BubbleBoxTrigger
    >
  </div>
</template>

<style scoped lang="scss" src="./MixtapeSampleClips.scss"></style>
