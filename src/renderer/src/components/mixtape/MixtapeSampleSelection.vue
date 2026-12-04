<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  rangeShortcut,
  stemChord,
  stemShortcutKinds
} from '@renderer/composables/mixtape/mixtapeShortcuts'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import {
  isStemRangeField,
  muteRangeFields,
  stemRangeFields,
  mutedStemId,
  type StemRangeAction,
  type StemRangeField
} from '@shared/mixtapeVocalOnly'
import BaseSelect from '../BaseSelect.vue'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { useI18n } from 'vue-i18n'
import {
  SAMPLE_STEM_GROUPS,
  roundSampleSec,
  SAMPLE_MIN_LENGTH,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import type { TimelineTrackLayout } from '@renderer/composables/mixtape/types'

const props = defineProps<{
  item: TimelineTrackLayout
  duration: number
  enabled: boolean
  busy: boolean
  resolveBeats: (item: TimelineTrackLayout, duration: number) => number[]
}>()
const emit = defineEmits<{
  select: []
  library: [start: number, end: number, role: 'vocal' | 'instrumental']
  stemRange: [field: StemRangeAction, start: number, end: number]
  create: [clip: MixtapeSampleClip]
  export: [clip: MixtapeSampleClip]
}>()
const { t } = useI18n()
const range = ref<{ start: number; end: number }>()
const selecting = ref(false)
const select = ref<InstanceType<typeof BaseSelect>>()
const stemMenu = ref(false)
function switchMenu(stems: boolean) {
  stemMenu.value = stems
  void nextTick(() => select.value?.openDropdown())
}
const { isMac, formatChord } = useMixtapeShortcutLabels()
const sourceName = (field: StemRangeField) => {
  const stem = mutedStemId(field)
  return stem ? t('mixtape.sampleSources.' + stem) : t('mixtape.sampleSources.vocal')
}
const rangeOptions = computed(() =>
  [...Object.values(muteRangeFields), 'vocalOnlyRanges' as const].map((field) => {
    const selected = range.value
    const active =
      selected &&
      props.item.track[field]?.some((r) => r.startSec <= selected.start && r.endSec >= selected.end)
    const key =
      field === 'vocalOnlyRanges'
        ? active
          ? 'restoreRangeSolo'
          : 'soloRangeVocal'
        : active
          ? 'restoreRangeStem'
          : 'muteRangeStem'
    return { value: field, label: t('mixtape.' + key, { source: sourceName(field) }) }
  })
)
const stemOptions = computed(() => [
  { value: 'stems', label: t('mixtape.stemsInRange') },
  { value: 'full', label: t('mixtape.sampleCopyFull') },
  ...stemShortcutKinds.map((value) => ({
    value,
    label: t('mixtape.copySelectedStem', { source: t('mixtape.sampleSources.' + value) })
  })),
  { value: 'voices', label: t('mixtape.libraryFit.voices') },
  { value: 'library', label: t('mixtape.libraryFit.label') }
])
const backingOnly = computed(
  () =>
    range.value &&
    props.item.track.instrumentalRanges?.some(
      (r) => r.startSec <= range.value!.start && r.endSec >= range.value!.end
    )
)
const processingOptions = computed(() => [
  ...rangeOptions.value,
  {
    value: backingOnly.value ? 'instrumentalRanges' : 'backingOnly',
    label: t(backingOnly.value ? 'mixtape.releaseBacking' : 'mixtape.keepBacking')
  },
  {
    value: 'clear',
    label: t('mixtape.clearRangeEdits'),
    disabled:
      !range.value ||
      !stemRangeFields.some((field) =>
        props.item.track[field]?.some(
          (r) => r.startSec < range.value!.end && r.endSec > range.value!.start
        )
      )
  },
  { value: 'back', label: '‹ ' + t('mixtape.sampleExtract') }
])
let pointer: { id: number; first: number; beats: number[] } | null = null
const valid = computed(
  () => range.value && range.value.end - range.value.start >= SAMPLE_MIN_LENGTH - 0.00001
)
const selectionStyle = computed(() =>
  range.value && props.duration
    ? {
        left: `${(range.value.start / props.duration) * 100}%`,
        width: `${((range.value.end - range.value.start) / props.duration) * 100}%`
      }
    : undefined
)
function localTime(event: PointerEvent, beats: number[]) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  const raw = ratio * props.duration
  if (event.altKey || !beats.length) return roundSampleSec(raw)
  return roundSampleSec(
    beats.reduce((best, sec) => (Math.abs(sec - raw) < Math.abs(best - raw) ? sec : best))
  )
}
function begin(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || props.busy || !props.duration) return
  stemMenu.value = false
  emit('select')
  const beats = props
    .resolveBeats(props.item, props.duration)
    .map((beat) => beat - props.item.startSec)
    .filter((beat) => beat >= 0 && beat <= props.duration)
  const first = localTime(event, [0, ...beats, props.duration])
  pointer = { id: event.pointerId, first, beats: [0, ...beats, props.duration] }
  range.value = { start: first, end: first }
  selecting.value = true
  const stage = event.currentTarget as HTMLElement
  stage.focus({ preventScroll: true })
  stage.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) return
  const time = localTime(event, pointer.beats)
  range.value = { start: Math.min(pointer.first, time), end: Math.max(pointer.first, time) }
}
function end(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) return
  move(event)
  pointer = null
  selecting.value = false
  if (!valid.value) range.value = undefined
}
function cancel() {
  pointer = null
  selecting.value = false
  range.value = undefined
  stemMenu.value = false
}
function openSelectionAction(event: MouseEvent) {
  if (!valid.value) return
  event.preventDefault()
  event.stopPropagation()
  switchMenu(false)
}
function optionShortcut(value: unknown) {
  if (value === 'full') return formatChord(rangeShortcut)
  const index = stemShortcutKinds.findIndex((kind) => kind === value)
  return index < 0 ? '' : formatChord(stemChord(index))
}
function extractShortcut(event: KeyboardEvent) {
  if (
    !props.enabled ||
    props.busy ||
    !valid.value ||
    selecting.value ||
    event.defaultPrevented ||
    event.isComposing ||
    event.shiftKey ||
    event.target !== event.currentTarget
  )
    return
  const primary = isMac.value ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  const index = /^Digit[1-6]$/.test(event.code) ? Number(event.code.slice(-1)) - 1 : -1
  const stem = stemShortcutKinds[index]
  const kind =
    primary && !event.altKey && event.code === 'KeyL'
      ? 'full'
      : event.altKey && !event.ctrlKey && !event.metaKey && !!stem
        ? stem
        : null
  if (!kind) return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) create(kind)
}
function create(kind: unknown) {
  if (kind === 'stems' || kind === 'back') {
    switchMenu(kind === 'stems')
    return
  }
  if ((kind === 'library' || kind === 'voices') && range.value && valid.value && !props.busy) {
    emit(
      'library',
      range.value.start,
      range.value.end,
      kind === 'voices' ? 'vocal' : 'instrumental'
    )
    cancel()
    return
  }
  if (
    (isStemRangeField(kind) || kind === 'clear' || kind === 'backingOnly') &&
    valid.value &&
    range.value &&
    !props.busy
  ) {
    emit('stemRange', kind, range.value.start, range.value.end)
    cancel()
    return
  }
  if (kind !== 'full' && (typeof kind !== 'string' || !Object.hasOwn(SAMPLE_STEM_GROUPS, kind)))
    return
  if (!valid.value || !range.value || props.busy) return
  emit('create', selectedClip(kind as MixtapeSampleClip['kind'], range.value))
  cancel()
}
function selectedClip(
  kind: MixtapeSampleClip['kind'],
  span: { start: number; end: number }
): MixtapeSampleClip {
  return {
    id: crypto.randomUUID(),
    trackId: props.item.track.id,
    kind,
    sourceStartSec: span.start,
    sourceEndSec: span.end,
    startSec: roundSampleSec(Math.max(0, props.item.startSec + span.start)),
    followOffsetSec: roundSampleSec(span.start),
    gainDb: 0
  }
}
function exportSelection() {
  if (props.busy || !valid.value || !range.value) return
  emit('export', selectedClip('full', range.value))
}
watch(
  () => props.enabled,
  (active) => {
    if (!active) cancel()
  }
)
</script>

<template>
  <div
    class="sample-selection"
    tabindex="-1"
    :aria-label="t('mixtape.sampleSelectionHint')"
    @pointerdown.stop.prevent="begin"
    @pointermove.stop="move"
    @pointerup.stop="end"
    @pointercancel="cancel"
    @mousedown.stop
    @contextmenu="openSelectionAction"
    @dblclick.stop
    @keydown="extractShortcut"
    @keydown.esc.stop.prevent="cancel"
  >
    <div v-if="range" class="sample-selection__range" :style="selectionStyle">
      <div
        v-if="valid && !selecting"
        class="sample-selection__actions"
        @pointerdown.stop
        @pointerup.stop
        @mousedown.stop
        @click.stop
      >
        <BaseSelect
          ref="select"
          :model-value="null"
          :options="stemMenu ? processingOptions : stemOptions"
          :width="160"
          :disabled="busy"
          :placeholder="t(stemMenu ? 'mixtape.stemsInRange' : 'mixtape.sampleExtract')"
          :aria-label="t(stemMenu ? 'mixtape.stemsInRange' : 'mixtape.sampleExtract')"
          @update:model-value="create"
        >
          <template #option="{ option }">
            <span class="sample-selection__option"
              >{{ option.label
              }}<kbd v-if="optionShortcut(option.value)">{{
                optionShortcut(option.value)
              }}</kbd></span
            >
          </template>
        </BaseSelect>
        <bubbleBoxTrigger
          wrapper-tag="span"
          tag="button"
          type="button"
          class="sample-selection__export"
          :disabled="busy"
          :title="t('mixtape.exportSelection')"
          :aria-label="t('mixtape.exportSelection')"
          @keydown.space.stop
          @click="exportSelection"
        >
          <svg
            viewBox="0 0 16 16"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M8 2v7m-3-3 3 3 3-3M2.5 10v3h11v-3" />
          </svg>
        </bubbleBoxTrigger>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.sample-selection {
  position: absolute;
  inset: 0;
  /* A repeated waveform is selectable in Sample mode, including over the loop marker. */
  z-index: 10;
  cursor: crosshair;
  touch-action: none;
  outline: none;
}
.sample-selection__range {
  position: absolute;
  inset-block: 0;
  border-inline: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  pointer-events: none;
}
.sample-selection__actions {
  display: flex;
  align-items: stretch;
  gap: 3px;
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  pointer-events: auto;
}
.sample-selection__option {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 100%;
}
.sample-selection__option kbd {
  font: inherit;
  font-size: 10px;
  color: var(--text-weak);
}
.sample-selection__export {
  display: grid;
  place-items: center;
  width: 26px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text);
  background: var(--bg-elev);
  cursor: pointer;
}
.sample-selection__export:hover:enabled,
.sample-selection__export:focus-visible {
  color: var(--accent);
  border-color: currentColor;
}
</style>
