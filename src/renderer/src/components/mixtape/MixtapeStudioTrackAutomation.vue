<script setup lang="ts">
import type { useStudioAutomationRecorder } from '../../composables/mixtape/useStudioAutomationRecorder'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MixtapeEnvelopeOverlay from './MixtapeEnvelopeOverlay.vue'
import {
  buildMixEnvelopePolylineByControlPoints,
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM
} from '@renderer/composables/mixtape/gainEnvelope'
import {
  studioEqParams,
  studioToneParams,
  pickStudioCurve,
  type StudioTransitionCategory,
  studioStemParams,
  type StudioCurveView
} from '@renderer/composables/mixtape/studioTransitionControls'
import type { MixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'
import type { MixParamId } from '@renderer/composables/mixtape/useMixtapeMixParamUi'
import type {
  MixtapeEnvelopeParamId,
  TimelineTrackLayout
} from '@renderer/composables/mixtape/types'

const props = defineProps<{
  recorder: ReturnType<typeof useStudioAutomationRecorder>
  editor: MixtapeGainEnvelopeEditor
  item: TimelineTrackLayout
  duration: number
  view: StudioCurveView
  param: MixParamId
  editable: boolean
  isolate: boolean
  segmentMode: boolean
  transitionMode?: StudioTransitionCategory
  visible: boolean
}>()
const emit = defineEmits<{ selectCurve: [param: MixtapeEnvelopeParamId] }>()
const editingStems = computed(() => props.transitionMode === 'stems')
const editingTone = computed(
  () =>
    props.transitionMode === 'curves' &&
    props.editable &&
    !props.segmentMode &&
    studioToneParams.some((p) => p.id === props.param)
)
const { t } = useI18n()
const editingEq = computed(
  () => props.editable && studioEqParams.some((param) => param === props.param)
)
const showEq = computed(() => editingEq.value || props.view === 'eq')
const showStemRows = computed(
  () =>
    editingStems.value ||
    (!props.editable &&
      props.visible &&
      props.view === 'stems' &&
      studioStemParams.some((stem) => {
        const points = props.item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]]
        return points?.some(({ gain }) => Math.abs(gain - 1) > 0.000001)
      }))
)

function preview(param: MixtapeEnvelopeParamId) {
  const recorded =
    props.recorder.armed.value &&
    (param === 'volume' || param === 'low' || param === 'mid' || param === 'high')
      ? props.recorder.displayCurve(props.item.track.id, param)
      : undefined
  const { points, durationSec } = recorded
    ? { points: recorded, durationSec: props.duration }
    : props.editor.resolveDisplayEnvelope(props.item.track.id, param)
  return {
    param,
    source: { param, points, durationSec },
    points: buildMixEnvelopePolylineByControlPoints({
      param,
      points,
      durationSec,
      normalize: false
    }),
    flat: points.every(({ gain }) => Math.abs(gain - 1) <= 0.000001)
  }
}

const eqOrVolume = computed(() => {
  if (props.isolate || !props.visible || showStemRows.value) return []
  if (editingTone.value) {
    return studioToneParams
      .filter((p) => p.id !== props.param)
      .map((p) => preview(p.id))
      .filter((p) => !p.flat)
  }
  if (showEq.value) {
    return studioEqParams.filter((param) => !props.editable || param !== props.param).map(preview)
  }
  if (!props.editable && props.view === 'volume') {
    const volume = preview('volume')
    return volume.flat ? [] : [volume]
  }
  return []
})
const hovered = ref<MixtapeEnvelopeParamId>()
const selectedLine = computed(() => {
  const param = studioToneParams.find((p) => p.id === props.param)?.id
  return param
    ? { param, ...props.editor.resolveDisplayEnvelope(props.item.track.id, param) }
    : undefined
})
function hitReference(e: PointerEvent) {
  if (
    !editingTone.value ||
    props.isolate ||
    !eqOrVolume.value.length ||
    props.editor.envelopeTool.value !== 'edit' ||
    props.editor.isEnvelopeGestureActive.value ||
    !e.isPrimary ||
    !(e.target instanceof HTMLElement) ||
    !e.target.classList.contains('lane-track__envelope-points') ||
    !selectedLine.value
  )
    return
  const rect = e.target.getBoundingClientRect()
  return pickStudioCurve(
    selectedLine.value,
    eqOrVolume.value.map((p) => p.source),
    (e.clientX - rect.left) / rect.width,
    e.clientY - rect.top,
    rect.height
  )
}
function hoverReference(e: PointerEvent) {
  if (e.buttons) return
  hovered.value = hitReference(e)
  if (hovered.value) {
    props.editor.handleEnvelopeStageMouseLeave()
    e.stopPropagation()
  }
}
function chooseReference(e: PointerEvent) {
  hovered.value = undefined
  if (e.button !== 0) return
  const param = hitReference(e)
  // The capture phase switches the editor before its normal pointer-down handler.
  if (param) emit('selectCurve', param)
}
const stemRows = computed(() =>
  showStemRows.value
    ? studioStemParams
        .filter((stem) => !props.isolate || (props.editable && props.param === stem))
        .map((stem) => ({
          ...preview(stem),
          stem,
          active: editingStems.value && props.editable && props.param === stem
        }))
    : []
)
function handleStemRowKeydown(e: KeyboardEvent, currentStem: MixtapeEnvelopeParamId) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
  if (e.key === 'Home' || e.key === 'End') {
    const target = e.key === 'Home' ? studioStemParams[0] : studioStemParams.at(-1)
    if (target && target !== currentStem) {
      e.preventDefault()
      e.stopPropagation()
      emit('selectCurve', target)
    }
    return
  }
  const down = e.key === 'ArrowDown' || e.code === 'BracketRight' || e.key === ']'
  const up = e.key === 'ArrowUp' || e.code === 'BracketLeft' || e.key === '['
  if (down || up) {
    const idx = studioStemParams.indexOf(currentStem as (typeof studioStemParams)[number])
    if (idx < 0) return
    const next = studioStemParams[idx + (down ? 1 : -1)]
    if (!next) return
    e.preventDefault()
    e.stopPropagation()
    emit('selectCurve', next)
    return
  }
  const digit = Number.parseInt(e.key, 10)
  if (digit >= 1 && digit <= studioStemParams.length) {
    e.preventDefault()
    e.stopPropagation()
    emit('selectCurve', studioStemParams[digit - 1])
  }
}
</script>

<template>
  <div
    v-if="stemRows.length"
    class="studio-stem-automation"
    :data-editing="editingStems"
    :class="{ isolated: isolate }"
  >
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
        @click.stop="emit('selectCurve', row.stem)"
        @keydown="handleStemRowKeydown($event, row.stem)"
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
    :class="{ 'shows-eq': showEq, 'over-reference': hovered && !isolate }"
    @pointermove.capture="hoverReference"
    @pointerdown.capture="chooseReference"
    @pointerleave="hovered = undefined"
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
        :class="{ 'is-flat': line.flat, 'is-hovered': line.param === hovered }"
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
.studio-automation-preview.is-reference polyline.is-hovered {
  opacity: 1;
  stroke-width: 3px;
}
.studio-track-automation.over-reference :deep(.lane-track__envelope-points) {
  cursor: ns-resize !important;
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
  container: stem-rows / size;
  inset-block: 32px 4px;
  display: grid;
  grid-template-rows: repeat(4, minmax(0, 1fr));
}
.studio-stem-automation.isolated {
  grid-template-rows: minmax(0, 1fr);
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
@container stem-rows (height < 48px) {
  .studio-stem-activate span,
  .studio-stem-automation-row:not(.is-active) .studio-stem-automation-label {
    display: none;
  }
  .studio-stem-automation-row.is-active .studio-stem-automation-label {
    top: 50%;
    transform: translateY(-50%);
  }
}
</style>
