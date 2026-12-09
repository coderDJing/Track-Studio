<script setup lang="ts">
import MixtapeSampleBackingSwap from './MixtapeSampleBackingSwap.vue'
import MixtapeVocalEndingControl from './MixtapeVocalEndingControl.vue'
import MixtapeBackingSwapControl from './MixtapeBackingSwapControl.vue'
import openContextMenu from '../rightClickMenu'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseSelect, { type SelectOption } from '@renderer/components/BaseSelect.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import {
  SAMPLE_GAIN_MAX_DB,
  SAMPLE_GAIN_MIN_DB,
  SAMPLE_MIN_LENGTH,
  type SampleCurve,
  roundSampleSec,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { TIMELINE_SIDE_PADDING_PX } from '@renderer/composables/mixtape/constants'
import { placeSampleAt, toggleSampleLink } from '@renderer/composables/mixtape/mixtapeSampleLinks'
import {
  sampleClipLength,
  sampleSourceDuration
} from '@renderer/composables/mixtape/timelineSampleClips'
import type { MixtapeTrack } from '@renderer/composables/mixtape/types'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import MixtapeSampleVolume from './MixtapeSampleVolume.vue'
import MixtapeSampleFades from './MixtapeSampleFades.vue'
import MixtapeSampleWaveform from './MixtapeSampleWaveform.vue'

const props = defineProps<{
  selection: ReadonlySet<string>
  clips: MixtapeSampleClip[]
  tracks: MixtapeTrack[]
  laneCount: number
  displayLanes: ReadonlyMap<string, number>
  sourceStarts: ReadonlyMap<string, number>
  pxPerSec: number
  busy: boolean
  durationOf: (track: MixtapeTrack) => number
  snapSec: (sec: number) => number
  loadWaveform: (clip: MixtapeSampleClip, bins?: number, stale?: () => boolean) => Promise<number[]>
}>()
const emit = defineEmits<{
  update: [clip: MixtapeSampleClip]
  remove: [id: string]
  export: [clip: MixtapeSampleClip, name: string]
}>()
const { t, n } = useI18n()
const plane = ref<HTMLElement>()
const selectedId = ref('')
const editingVolume = ref<SampleCurve | ''>('')
const sampleCurveBands: SampleCurve[] = ['volume', 'low', 'mid', 'high', 'filter', 'echo', 'reverb']
const sampleCurveOptions = computed<SelectOption[]>(() => [
  {
    value: '',
    label: t(editingVolume.value ? 'mixtape.sampleCurve.close' : 'mixtape.sampleCurve.label')
  },
  ...sampleCurveBands.map((band) => ({
    value: band,
    label: t('mixtape.sampleCurve.' + band)
  }))
])
const handleSampleCurveChange = (value: string | number | boolean | null | undefined) => {
  if (value === '') {
    editingVolume.value = ''
    return
  }
  if (typeof value === 'string' && (sampleCurveBands as readonly string[]).includes(value)) {
    editingVolume.value = value as SampleCurve
  }
}
watch(selectedId, () => {
  editingVolume.value = ''
})
const draft = ref<{ clip: MixtapeSampleClip; displayLane: number }>()
const items = computed(() => {
  const tracks = new Map(props.tracks.map((track) => [track.id, track]))
  return props.clips.flatMap((clip) => {
    const track = tracks.get(clip.trackId)
    const lane = props.displayLanes.get(clip.id)
    if ((!track && !clip.externalSource) || lane === undefined) return []
    const duration =
      clip.externalSource?.durationSec ??
      (track ? sampleSourceDuration(track, props.durationOf) : 0)
    return sampleClipLength(clip, duration) ? [{ clip, track, duration, lane }] : []
  })
})
const selected = computed(() => items.value.find((item) => item.clip.id === selectedId.value)?.clip)
function clipTitle(clip: MixtapeSampleClip, track?: MixtapeTrack) {
  if (clip.externalSource || !track)
    return clip.externalSource?.label ?? clip.externalSource?.filePath.split(/[\\/]/).pop() ?? ''
  return clip.kind === 'full'
    ? track.title
    : `${track.title} · ${t('mixtape.sampleSources.' + clip.kind)}`
}

type DragMode = 'move' | 'left' | 'right'
let drag:
  | {
      id: number
      mode: DragMode
      clip: MixtapeSampleClip
      duration: number
      lane: number
      x: number
      px: number
      plane: HTMLElement
    }
  | undefined

function begin(event: PointerEvent, clip: MixtapeSampleClip, duration: number, mode: DragMode) {
  const lane = props.displayLanes.get(clip.id)
  if (
    !plane.value ||
    lane === undefined ||
    props.busy ||
    drag ||
    !event.isPrimary ||
    event.button !== 0 ||
    !(props.pxPerSec > 0)
  )
    return
  selectedId.value = clip.id
  const handle = event.currentTarget as HTMLElement
  handle.focus({ preventScroll: true })
  handle.setPointerCapture(event.pointerId)
  drag = {
    id: event.pointerId,
    mode,
    clip,
    duration,
    lane,
    x: event.clientX - plane.value.getBoundingClientRect().left,
    px: props.pxPerSec,
    plane: plane.value
  }
}

function laneAtPointer(y: number, fallback: number) {
  const rows = plane.value?.parentElement?.querySelectorAll<HTMLElement>('[data-sample-row]')
  let nearest = fallback
  let distance = Infinity
  for (const row of rows ?? []) {
    const { top, bottom } = row.getBoundingClientRect()
    const gap = Math.max(top - y, y - bottom, 0)
    if (gap >= distance) continue
    nearest = Number(row.dataset.sampleRow)
    distance = gap
  }
  return nearest
}

function move(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  const { clip, duration, mode, lane, x, px, plane } = drag
  const distanceX = event.clientX - plane.getBoundingClientRect().left - x
  const displayLane = mode === 'move' ? laneAtPointer(event.clientY, lane) : lane
  if (Math.abs(distanceX) < 2 && displayLane === lane) {
    draft.value = undefined
    return
  }
  const shift = distanceX / px
  const sourceEndSec = Math.min(duration, clip.sourceEndSec)
  const length = sourceEndSec - clip.sourceStartSec
  const anchor = mode === 'right' ? clip.startSec + length : clip.startSec
  const rawTarget = anchor + shift
  const target =
    Math.abs(distanceX) < 2 ? anchor : event.altKey ? rawTarget : props.snapSec(rawTarget)
  const delta = target - anchor
  let edited: MixtapeSampleClip
  if (mode === 'left') {
    const offset = roundSampleSec(
      Math.max(
        -Math.min(clip.startSec, clip.sourceStartSec),
        Math.min(length - SAMPLE_MIN_LENGTH, delta)
      )
    )
    edited = {
      ...clip,
      startSec: roundSampleSec(clip.startSec + offset),
      sourceStartSec: roundSampleSec(clip.sourceStartSec + offset),
      sourceEndSec
    }
  } else if (mode === 'right') {
    edited = {
      ...clip,
      sourceEndSec: roundSampleSec(
        Math.max(clip.sourceStartSec + SAMPLE_MIN_LENGTH, Math.min(duration, sourceEndSec + delta))
      )
    }
  } else
    edited = {
      ...clip,
      startSec: roundSampleSec(Math.max(0, target)),
      laneIndex: displayLane === lane ? (clip.laneIndex ?? lane) : displayLane
    }
  const sourceStart = props.sourceStarts.get(clip.trackId)
  if (sourceStart !== undefined && edited.startSec !== clip.startSec)
    edited = placeSampleAt(edited, edited.startSec, sourceStart)
  draft.value = { clip: edited, displayLane }
}
function end(event: PointerEvent) {
  if (event.pointerId !== drag?.id) return
  move(event)
  const clip = draft.value?.clip
  cancel()
  if (clip) emit('update', clip)
}
function cancel() {
  drag = undefined
  draft.value = undefined
}
function visibleLane(clip: MixtapeSampleClip, lane: number) {
  return draft.value?.clip.id === clip.id ? draft.value.displayLane : lane
}
function styleFor(clip: MixtapeSampleClip, duration: number, lane: number) {
  const display = draft.value?.clip.id === clip.id ? draft.value.clip : clip
  const left = `${TIMELINE_SIDE_PADDING_PX + Math.round(display.startSec * props.pxPerSec)}px`
  return {
    '--sample-lane': visibleLane(clip, lane),
    '--sample-left': left,
    left,
    width: `${Math.max(18, Math.round(sampleClipLength(display, duration) * props.pxPerSec))}px`
  }
}
function setVocalEnding(clip: MixtapeSampleClip, enabled: boolean) {
  const media = clip.externalSource,
    ending = media?.vocalEnding
  if (!media || !ending || props.busy || ending.enabled === enabled) return
  emit('update', {
    ...clip,
    externalSource: {
      ...media,
      filePath: enabled ? ending.joinedPath : ending.originalPath,
      vocalEnding: { ...ending, enabled }
    }
  })
}
function setGain(event: Event) {
  if (!selected.value) return
  const input = event.currentTarget as HTMLInputElement
  const value = input.valueAsNumber
  const gainDb = Number.isFinite(value)
    ? Math.max(SAMPLE_GAIN_MIN_DB, Math.min(SAMPLE_GAIN_MAX_DB, value))
    : selected.value.gainDb
  input.value = String(gainDb)
  emit('update', { ...selected.value, gainDb })
}
const renderingSwap = ref('')
const swapError = ref('')
async function moveBackingSwap(clip: MixtapeSampleClip, beat: number | null) {
  const media = clip.externalSource,
    swap = media?.backingSwap
  if (!media || !swap || beat === null || props.busy || renderingSwap.value) return
  const backingSwap = {
    ...swap,
    beats: [...swap.beats],
    beat,
    ...(swap.bass && { bass: { ...swap.bass } })
  }
  renderingSwap.value = clip.id
  swapError.value = ''
  try {
    const filePath: string = await window.electron.ipcRenderer.invoke('mixtape:store-mashup-part', {
      role: 'instrumental',
      backingSwap
    })
    const current = props.clips.find((c) => c.id === clip.id)
    if (
      !props.busy &&
      current?.externalSource?.backingSwap?.beat === swap.beat &&
      sameRendererFilePath(current.externalSource.filePath, media.filePath)
    )
      emit('update', {
        ...current,
        externalSource: { ...current.externalSource, filePath, backingSwap }
      })
  } catch (error) {
    swapError.value = clip.id
    console.error('[mixtape] Updating backing swap failed', error)
  } finally {
    renderingSwap.value = ''
  }
}
function toggleFollow(clip: MixtapeSampleClip) {
  const sourceStart = props.sourceStarts.get(clip.trackId)
  if (sourceStart !== undefined && !props.busy) emit('update', toggleSampleLink(clip, sourceStart))
}
async function sampleMenu(event: MouseEvent, clip: MixtapeSampleClip, track?: MixtapeTrack) {
  if (props.busy) return
  selectedId.value = clip.id
  const item = await openContextMenu({
    fitContent: true,
    clickEvent: event,
    menuArr: [
      [
        { menuName: clip.lastBeatEcho ? 'mixtape.removeSampleEcho' : 'mixtape.sampleEcho' },
        { menuName: 'mixtape.sampleExport' }
      ]
    ]
  })
  const current = props.clips.find((it) => it.id === clip.id)
  if (item === 'cancel' || !current || props.busy) return
  if (item.menuName !== 'mixtape.sampleExport') {
    const updated = { ...current }
    if (item.menuName === 'mixtape.removeSampleEcho') delete updated.lastBeatEcho
    else updated.lastBeatEcho = true
    emit('update', updated)
    return
  }
  const title = track?.title || clipTitle(current, track)
  emit('export', current, `${title} · ${current.sourceStartSec}–${current.sourceEndSec}s`)
}
function removeSelected() {
  if (selected.value && !props.busy && !drag) emit('remove', selected.value.id)
}
function clearSelection(event: FocusEvent) {
  if (
    !drag &&
    (!(event.relatedTarget instanceof Node) || !plane.value?.contains(event.relatedTarget))
  )
    selectedId.value = ''
}
watch(() => [props.pxPerSec, props.laneCount], cancel)
</script>

<template>
  <div
    v-if="items.length"
    ref="plane"
    class="sample-clips sample-clips--arrangement sample-clips--studio"
    :aria-label="t('mixtape.sampleParam')"
    style="--sample-row-height: var(--studio-sample-height); top: var(--studio-sample-offset)"
    @focusout="clearSelection"
  >
    <div
      v-for="{ clip, track, duration, lane } in items"
      :key="clip.id"
      class="sample-clip"
      :class="{
        'is-selected': selectedId === clip.id,
        'is-volume-editing': selectedId === clip.id && editingVolume,
        'arrangement-selected': selection.has('sample:' + clip.id)
      }"
      :style="styleFor(clip, duration, lane)"
      :data-sample-id="clip.id"
      :data-sample-lane="visibleLane(clip, lane)"
      @mousedown.stop
      @contextmenu.stop.prevent="sampleMenu($event, clip, track)"
      @keydown.esc.stop.prevent="cancel"
      @keydown.delete.stop.prevent="removeSelected"
      @keydown.backspace.stop.prevent="removeSelected"
    >
      <div class="sample-clip__surface">
        <MixtapeSampleWaveform
          :clip="clip"
          :source-version="`${duration}|${clip.externalSource?.filePath ?? track?.filePath}|${track?.stemReadyAt ?? ''}|${track?.stemVocalPath}|${track?.stemDrumsPath}|${track?.stemBassPath}|${track?.stemInstPath}`"
          :load-waveform="loadWaveform"
        />
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="sample-clip__body"
          :title="selectedId === clip.id && editingVolume ? '' : clipTitle(clip, track)"
          :aria-label="`${clipTitle(clip, track)} · ${n(clip.gainDb)} dB`"
          @focus="selectedId = clip.id"
          @pointerdown.stop.prevent="begin($event, clip, duration, 'move')"
          @pointermove="move"
          @pointerup="end"
          @pointercancel="cancel"
          @lostpointercapture="cancel"
          ><span>{{ clipTitle(clip, track) }}</span></bubbleBoxTrigger
        >
        <bubbleBoxTrigger
          v-for="edge in ['left', 'right'] as const"
          :key="edge"
          tag="button"
          type="button"
          class="sample-clip__trim"
          :class="`sample-clip__trim--${edge}`"
          :title="t(`mixtape.sampleTrim.${edge}`)"
          :aria-label="t(`mixtape.sampleTrim.${edge}`)"
          @focus="selectedId = clip.id"
          @pointerdown.stop.prevent="begin($event, clip, duration, edge)"
          @pointermove="move"
          @pointerup="end"
          @pointercancel="cancel"
          @lostpointercapture="cancel"
        />
        <MixtapeSampleVolume
          v-if="selectedId === clip.id && editingVolume && !draft"
          :clip="clip"
          :key="editingVolume"
          :channel="editingVolume"
          :duration="sampleClipLength(clip, duration)"
          :busy="busy"
          @change="emit('update', $event)"
        />
        <MixtapeSampleFades
          :clip="clip"
          :duration="sampleClipLength(clip, duration)"
          :busy="busy"
          @change="emit('update', $event)"
        />
        <MixtapeSampleBackingSwap
          v-if="
            selectedId === clip.id && clip.externalSource?.backingSwap && !draft && !editingVolume
          "
          :swap="clip.externalSource.backingSwap"
          :start="clip.sourceStartSec"
          :end="clip.sourceEndSec"
          :busy="busy || !!renderingSwap"
          @change="moveBackingSwap(clip, $event)"
        />
      </div>
      <div v-if="selected?.id === clip.id && !draft" class="sample-clip__options" @pointerdown.stop>
        <MixtapeVocalEndingControl
          v-if="clip.externalSource?.vocalEnding"
          :enabled="clip.externalSource.vocalEnding.enabled"
          :busy="busy"
          @change="setVocalEnding(clip, $event)"
        />
        <MixtapeBackingSwapControl
          v-if="clip.externalSource?.backingSwap"
          :beats="clip.externalSource.backingSwap.beats"
          :split-bass="!!clip.externalSource.backingSwap.bass"
          :beat="clip.externalSource.backingSwap.beat"
          :busy="busy || !!renderingSwap"
          @change="moveBackingSwap(clip, $event)"
        />
        <span v-if="swapError === clip.id" role="status">{{
          t('mixtape.libraryFit.swapError')
        }}</span>
        <bubbleBoxTrigger
          v-if="!clip.externalSource"
          wrapper-tag="span"
          tag="button"
          type="button"
          class="sample-clip__link"
          :aria-disabled="busy"
          shortcut="L"
          :aria-pressed="clip.followOffsetSec !== undefined"
          :aria-label="t('mixtape.sampleLink.label')"
          :title="
            t(
              clip.followOffsetSec === undefined
                ? 'mixtape.sampleLink.enable'
                : 'mixtape.sampleLink.disable'
            )
          "
          @click.stop="toggleFollow(clip)"
          ><svg viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="m6.5 9.5 3-3m-4.4 1.7-1.2 1.2a2.5 2.5 0 0 0 3.5 3.5l2.2-2.2m1.3-2.9 1.2-1.2a2.5 2.5 0 0 0-3.5-3.5L6.4 5.3"
            /></svg
        ></bubbleBoxTrigger>
        <bubbleBoxTrigger tag="span" :title="t('mixtape.sampleVolume.hint')">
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
        </bubbleBoxTrigger>
        <label class="sample-clip__gain">
          {{ t('mixtape.mixParamVolume') }}
          <input
            type="number"
            :min="SAMPLE_GAIN_MIN_DB"
            :max="SAMPLE_GAIN_MAX_DB"
            step="0.5"
            :value="selected.gainDb"
            :disabled="busy"
            @change="setGain"
            @keydown.stop
          />
          dB
        </label>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="sample-clip__delete"
          :title="t('mixtape.sampleRemove')"
          :aria-label="t('mixtape.sampleRemove')"
          :disabled="busy"
          @click.stop="removeSelected"
          >×</bubbleBoxTrigger
        >
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.sample-clips {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 6;
}
.sample-clips.sample-clips--arrangement .sample-clip {
  --sample-height: calc(var(--sample-row-height) - 6px);
  :deep(.sample-waveform) {
    height: calc(100% - 18px);
  }
}
.sample-clips--studio {
  --sample-curve-insets: 4px 7px;
}
.sample-clip {
  --sample-height: min(40px, calc(var(--sample-row-height) - 6px));
  position: absolute;
  top: calc(
    var(--sample-lane) * (var(--sample-row-height) + var(--mixtape-lane-gap)) +
      var(--sample-row-height) - var(--sample-height) - 3px
  );
  height: var(--sample-height);
  pointer-events: auto;
  color: color-mix(in srgb, var(--accent) 58%, var(--text));

  &.is-volume-editing {
    --sample-height: min(84px, calc(var(--sample-row-height) - 6px));
  }
  &.is-selected,
  &:hover {
    z-index: 1;
  }
  .sample-clip__surface {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 65%, var(--waveform-bg));
    background: color-mix(in srgb, var(--accent) 14%, var(--waveform-bg));
  }
  &.is-selected .sample-clip__surface,
  &:hover .sample-clip__surface {
    box-shadow: inset 0 0 0 1px var(--accent);
    background: color-mix(in srgb, var(--accent) 22%, var(--waveform-bg));
  }
  .sample-clip__surface button {
    position: absolute;
    padding: 0;
    border: 0;
    color: var(--text);
    background: transparent;
    touch-action: none;
    user-select: none;
    &:focus-visible {
      outline: 1px solid var(--text);
      outline-offset: -2px;
    }
  }
  .sample-clip__body {
    inset: 0;
    display: flex;
    align-items: flex-start;
    padding: 2px 11px 0;
    font-size: 10px;
    cursor: grab;
    span {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    &:active {
      cursor: grabbing;
    }
  }
  .sample-clip__trim {
    inset-block: 1px;
    width: 7px;
    cursor: ew-resize;
    &:hover,
    &:focus-visible {
      background: color-mix(in srgb, var(--accent) 42%, transparent);
    }
  }
  &:hover :deep(.sample-fade-handle),
  &:focus-within :deep(.sample-fade-handle) {
    opacity: 1;
    pointer-events: auto;
  }
  &:hover .sample-clip__trim::after,
  &.is-selected .sample-clip__trim::after {
    content: '';
    display: block;
    width: 2px;
    height: 12px;
    margin: auto;
    border-radius: 1px;
    background: currentColor;
    opacity: 0.7;
  }
  .sample-clip__trim--left {
    left: 1px;
  }
  .sample-clip__trim--right {
    right: 1px;
  }
}
:deep(.sample-volume-toggle.base-select) {
  height: 21px;
  font-size: 11px;
  color: var(--text);
  background: var(--bg-elev);
  border-color: transparent;
  border-radius: 3px;
  padding: 0 18px 0 5px;
}
:deep(.sample-volume-toggle.base-select:hover) {
  border-color: var(--border);
}
:deep(.sample-volume-toggle .base-select__arrow) {
  right: 3px;
  width: 11px;
  height: 11px;
}
.is-volume-editing :deep(.sample-volume-toggle.base-select) {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.sample-clip__options {
  position: absolute;
  bottom: calc(100% + 4px);
  left: max(0px, calc(var(--timeline-scroll-left, 0px) - var(--sample-left, 0px)));
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 4px 3px 7px;
  height: 27px;
  border: 1px solid var(--mixtape-panel-border-soft);
  border-radius: 5px;
  color: var(--text);
  background: var(--bg-elev);
  box-shadow: 0 1px 4px var(--mixtape-surface-overlay-shadow);
  font-size: 11px;
  white-space: nowrap;
}
.sample-clip__gain {
  display: flex;
  align-items: center;
  gap: 4px;
  input {
    width: 49px;
    height: 18px;
    border: 1px solid var(--mixtape-panel-border-soft);
    border-radius: 3px;
    padding-inline: 4px;
    color: var(--text);
    background: var(--bg-elev);
  }
}
.sample-clip__link {
  display: grid;
  place-items: center;
  width: 23px;
  height: 20px;
  padding: 0;
  cursor: pointer;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-weak);
  &[aria-pressed='true'] {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }
  &:hover {
    background: var(--mixtape-surface-soft-strong);
  }
  &:focus-visible {
    outline: 1px solid var(--accent);
  }
  svg {
    width: 14px;
    height: 14px;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    fill: none;
  }
}
.sample-clip__delete {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  color: inherit;
  background: transparent;
  cursor: pointer;
  &:hover {
    background: var(--mixtape-surface-soft-strong);
  }
}
</style>
