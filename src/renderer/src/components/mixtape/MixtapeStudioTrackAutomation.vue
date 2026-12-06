<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MixtapeEnvelopeOverlay from './MixtapeEnvelopeOverlay.vue'
import {
  buildMixEnvelopePolylineByControlPoints,
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  normalizeMixEnvelopePoints
} from '@renderer/composables/mixtape/gainEnvelope'
import {
  studioEqParams,
  studioStemParams,
  type StudioCurveView
} from '@renderer/composables/mixtape/studioTransitionControls'
import type { MixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'
import type { MixParamId } from '@renderer/composables/mixtape/useMixtapeMixParamUi'
import type {
  MixtapeEnvelopeParamId,
  MixtapeWaveformStemId,
  TimelineTrackLayout
} from '@renderer/composables/mixtape/types'

const props = defineProps<{
  editor: MixtapeGainEnvelopeEditor
  item: TimelineTrackLayout
  duration: number
  view: StudioCurveView
  param: MixParamId
  editable: boolean
  segmentMode: boolean
  editingStems: boolean
  visible: boolean
}>()
const emit = defineEmits<{ selectStem: [stem: MixtapeWaveformStemId] }>()
const { t } = useI18n()
const editingEq = computed(
  () => props.editable && studioEqParams.some((param) => param === props.param)
)
const showEq = computed(() => editingEq.value || props.view === 'eq')
const showStemRows = computed(
  () =>
    props.editingStems ||
    (!props.editable &&
      props.visible &&
      props.view === 'stems' &&
      studioStemParams.some((stem) => {
        const points = props.item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]]
        return points?.some(({ gain }) => Math.abs(gain - 1) > 0.000001)
      }))
)

function preview(param: MixtapeEnvelopeParamId) {
  const points = normalizeMixEnvelopePoints(
    param,
    props.item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
    props.duration
  )
  return {
    param,
    points: buildMixEnvelopePolylineByControlPoints({
      param,
      points,
      durationSec: props.duration,
      normalize: false
    }),
    flat: points.every(({ gain }) => Math.abs(gain - 1) <= 0.000001)
  }
}

const eqOrVolume = computed(() => {
  if (!props.visible || showStemRows.value) return []
  if (showEq.value) {
    return studioEqParams.filter((param) => !props.editable || param !== props.param).map(preview)
  }
  if (!props.editable && props.view === 'volume') {
    const volume = preview('volume')
    return volume.flat ? [] : [volume]
  }
  return []
})
const stemRows = computed(() =>
  showStemRows.value
    ? studioStemParams.map((stem) => ({
        ...preview(stem),
        stem,
        active: props.editingStems && props.editable && props.param === stem
      }))
    : []
)
</script>

<template>
  <div v-if="stemRows.length" class="studio-stem-automation" :data-editing="editingStems">
    <div
      v-for="row in stemRows"
      :key="row.stem"
      class="studio-stem-automation-row"
      :class="{ 'is-active': row.active }"
      :data-automation-param="row.stem"
    >
      <svg
        v-if="!row.active"
        class="studio-automation-preview"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline :class="{ 'is-flat': row.flat }" :points="row.points" />
      </svg>
      <MixtapeEnvelopeOverlay
        v-if="row.active"
        :editor="editor"
        :item="item"
        curve
        :segment-mode="segmentMode"
      />
      <button
        v-if="editingStems && editable && !row.active"
        type="button"
        class="studio-stem-activate"
        :aria-label="
          t('mixtape.studio.editStemCurve', { stem: t('mixtape.studio.stemParam.' + row.stem) })
        "
        @pointerdown.stop
        @mousedown.stop
        @click.stop="emit('selectStem', row.stem)"
      >
        <span v-if="item.width >= 64">{{ t('mixtape.studio.stemParam.' + row.stem) }}</span>
      </button>
      <span v-else-if="item.width >= 64" class="studio-stem-automation-label" aria-hidden="true">
        {{ t('mixtape.studio.stemParam.' + row.stem) }}
      </span>
    </div>
  </div>
  <div
    v-else-if="editable || eqOrVolume.length"
    class="studio-track-automation"
    :class="{ 'shows-eq': showEq }"
  >
    <svg
      v-if="eqOrVolume.length"
      class="studio-automation-preview"
      :class="{ 'is-reference': editable }"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline
        v-for="line in eqOrVolume"
        :key="line.param"
        :data-automation-param="line.param"
        :class="{ 'is-flat': line.flat }"
        :points="line.points"
      />
    </svg>
    <div
      v-if="editable"
      class="studio-active-automation"
      :data-automation-param="editingEq ? param : undefined"
    >
      <MixtapeEnvelopeOverlay :editor="editor" :item="item" curve :segment-mode="segmentMode" />
    </div>
  </div>
</template>

<style scoped>
.studio-track-automation,
.studio-active-automation,
.studio-stem-automation {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.studio-active-automation[data-automation-param],
.studio-stem-automation-row {
  --mix-envelope-line-color: var(--studio-automation-color);
}
.studio-track-automation :deep(.lane-track__envelope-points),
.studio-stem-automation-row :deep(.lane-track__envelope-points) {
  pointer-events: auto;
}
.studio-track-automation.shows-eq::before {
  position: absolute;
  z-index: 1;
  inset: 23px 0 0;
  background: color-mix(in srgb, var(--waveform-bg) 64%, transparent);
  content: '';
}
.studio-automation-preview {
  --preview-top: 23px;
  position: absolute;
  z-index: 2;
  top: var(--preview-top);
  left: calc(-1 * var(--lane-track-border-width));
  width: calc(100% + var(--lane-track-border-width) * 2);
  height: calc(100% - var(--preview-top) - 4px);
  overflow: visible;
  pointer-events: none;
}
.studio-automation-preview.is-reference {
  --preview-top: 4px;
}
.studio-automation-preview polyline {
  fill: none;
  stroke: var(--studio-automation-color, var(--text));
  stroke-width: 1.5px;
  opacity: 0.9;
  vector-effect: non-scaling-stroke;
}
.studio-automation-preview.is-reference polyline {
  opacity: 0.64;
}
.studio-automation-preview polyline.is-flat {
  opacity: 0.33;
  stroke-dasharray: 4 4;
}
.studio-automation-preview
  polyline.is-flat:is(
    [data-automation-param='low'],
    [data-automation-param='mid'],
    [data-automation-param='high']
  ) {
  stroke-dasharray: 4 8;
}
.studio-automation-preview polyline.is-flat[data-automation-param='mid'] {
  stroke-dashoffset: -4px;
}
.studio-automation-preview polyline.is-flat[data-automation-param='high'] {
  stroke-dashoffset: -8px;
}

.studio-stem-automation {
  inset-block: 32px 4px;
  display: grid;
  grid-template-rows: repeat(4, minmax(0, 1fr));
}
.studio-stem-automation-row {
  position: relative;
  box-shadow: inset 0 1px color-mix(in srgb, var(--studio-automation-color) 32%, var(--border));
  background: color-mix(in srgb, var(--studio-automation-color) 7%, transparent);
}
.studio-stem-automation-row.is-active {
  background: color-mix(in srgb, var(--studio-automation-color) 16%, transparent);
}
.studio-stem-automation-row .studio-automation-preview {
  --preview-top: 2px;
  height: calc(100% - 4px);
}
.studio-stem-automation-row :deep(.lane-track__envelope-svg),
.studio-stem-automation-row :deep(.lane-track__envelope-points) {
  top: 2px;
  bottom: 2px;
  height: calc(100% - 4px);
}
.studio-stem-automation-row :deep(.lane-track__envelope-point::before) {
  height: 12px;
}
.studio-stem-automation-row :deep(.envelope-bend-handle::before) {
  inset-block: -2px;
}
.studio-stem-activate {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: flex-start;
  inset: 0;
  width: 100%;
  padding: 0;
  border: 0;
  color: inherit;
  background: transparent;
  pointer-events: auto;
  cursor: pointer;
  font: inherit;
  text-align: start;
}
.studio-stem-activate:hover {
  background: color-mix(in srgb, var(--studio-automation-color) 13%, transparent);
}
.studio-stem-activate:focus-visible {
  outline: 1px solid var(--studio-automation-color);
  outline-offset: -1px;
}
.studio-stem-activate span,
.studio-stem-automation-label {
  position: absolute;
  z-index: 4;
  top: 0;
  left: max(4px, calc(var(--timeline-scroll-left, 0px) - var(--track-start, 0px) + 4px));
  max-width: calc(100% - 8px);
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 3px;
  border-radius: 2px;
  color: var(--text);
  background: color-mix(in srgb, var(--bg-elev) 88%, var(--studio-automation-color));
  font-size: 10px;
  line-height: 12px;
  white-space: nowrap;
  pointer-events: none;
}
</style>
