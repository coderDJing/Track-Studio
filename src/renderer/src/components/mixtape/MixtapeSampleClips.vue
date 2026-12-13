<script setup lang="ts">
import { inject } from 'vue'
import MixtapeScratchMenu from './MixtapeScratchMenu.vue'
import {
  resetSampleAdjustments,
  useSampleClipMenu
} from '../../composables/mixtape/useSampleClipMenu'
import { sampleRepeatChange } from '../../composables/mixtape/studioSampleRepeat'
import { studioSampleFxKey } from '../../composables/mixtape/useStudioSampleFx'
import MixtapeSampleFxOverlay from './MixtapeSampleFxOverlay.vue'
import { sampleCurveKeys } from '../../composables/mixtape/mixtapeShortcuts'
import { STUDIO_INPUT_LANE } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../../composables/useMixtape'
import MixtapeSampleBounce from './MixtapeSampleBounce.vue'
import { quantizeSample } from '../../composables/mixtape/studioSampleQuantize'
import MixtapeInputWaveform from './MixtapeInputWaveform.vue'
import type { useStudioInputRecorder } from '../../composables/mixtape/useStudioInputRecorder'
import MixtapeSampleBackingSwap from './MixtapeSampleBackingSwap.vue'
import MixtapeVocalEndingControl from './MixtapeVocalEndingControl.vue'
import MixtapeBackingSwapControl from './MixtapeBackingSwapControl.vue'
import { splitStudioSample, joinStudioSamples } from '../../composables/mixtape/studioSampleSplit'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseSelect, { type SelectOption } from '@renderer/components/BaseSelect.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import {
  SAMPLE_GAIN_MAX_DB,
  SAMPLE_GAIN_MIN_DB,
  SAMPLE_MIN_LENGTH,
  type ArrangementChanges,
  type SampleCurve,
  roundSampleSec,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { TIMELINE_SIDE_PADDING_PX } from '@renderer/composables/mixtape/constants'
import {
  deleteStudioSamples,
  toggleArrangementSelection
} from '../../composables/mixtape/arrangementGestures'
import {
  placeSampleAt,
  toggleSampleLink,
  sampleAnchorId,
  sampleLinkTarget
} from '@renderer/composables/mixtape/mixtapeSampleLinks'
import {
  sampleClipLength,
  sampleSourceDuration
} from '@renderer/composables/mixtape/timelineSampleClips'
import type { MixtapeTrack } from '@renderer/composables/mixtape/types'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import MixtapeSampleVolume from './MixtapeSampleVolume.vue'
import MixtapeSamplePitch from './MixtapeSamplePitch.vue'
import MixtapeSampleQuickTools from './MixtapeSampleQuickTools.vue'
import MixtapeSampleFades from './MixtapeSampleFades.vue'
import MixtapeSampleViews from './MixtapeSampleViews.vue'
import MixtapeSampleWaveform from './MixtapeSampleWaveform.vue'

const fxPanel = inject(studioSampleFxKey)
const fxSample = fxPanel?.state
const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  notify: (message: string) => void
  closeAudition: () => void
  input: ReturnType<typeof useStudioInputRecorder>
  commit: (change: ArrangementChanges) => Promise<boolean>
  selection: ReadonlySet<string>
  clips: MixtapeSampleClip[]
  tracks: MixtapeTrack[]
  visibleRows: readonly number[]
  formatKey: (track: MixtapeTrack) => string
  displayLanes: ReadonlyMap<string, number>
  sourceStarts: ReadonlyMap<string, number>
  pxPerSec: number
  busy: boolean
  durationOf: (track: MixtapeTrack) => number
  snapSec: (sec: number) => number
  loadWaveform: ReturnType<typeof useMixtape>['loadSampleWaveform']
}>()
const emit = defineEmits<{
  update: [clip: MixtapeSampleClip]
  remove: [id: string]
  export: [clip: MixtapeSampleClip, name: string]
}>()
const { t, n } = useI18n()
const plane = ref<HTMLElement>()
const selectedId = ref('')
const editors = ref<InstanceType<typeof MixtapeSampleVolume>[]>([])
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
    if ((!track && !clip.externalSource) || lane === undefined || !props.visibleRows.includes(lane))
      return []
    const duration =
      clip.externalSource?.durationSec ??
      (track ? sampleSourceDuration(track, props.durationOf, clip) : 0)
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
      toggle: boolean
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
    toggle: event.ctrlKey || event.metaKey,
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
    Math.abs(distanceX) < 2
      ? anchor
      : event.altKey || event.ctrlKey || event.metaKey
        ? rawTarget
        : props.snapSec(rawTarget)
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
  const sourceStart = props.sourceStarts.get(sampleAnchorId(clip))
  if (sourceStart !== undefined && edited.startSec !== clip.startSec)
    edited = placeSampleAt(edited, edited.startSec, sourceStart)
  draft.value = { clip: edited, displayLane }
}
function end(event: PointerEvent) {
  if (event.pointerId !== drag?.id) return
  move(event)
  const clip = draft.value?.clip
  if (drag.toggle) {
    const id = 'sample:' + drag.clip.id
    const { arrangementSelection } = props.mix
    arrangementSelection.value = clip
      ? new Set([id])
      : toggleArrangementSelection(props.selection, id)
  }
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
  const row = visibleLane(clip, lane)
  return {
    '--sample-top': props.mix.display.rowMetrics(row)?.top + 'px',
    '--sample-row-height': props.mix.display.sampleHeight(row),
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
const linkTarget = computed(
  () =>
    selected.value &&
    sampleLinkTarget(
      selected.value,
      props.mix.laneTracks.value.flat(),
      props.mix.resolveTrackDurationSeconds
    )
)
const linkHint = computed(() => {
  const item = linkTarget.value
  const linked = selected.value?.followOffsetSec !== undefined
  return item
    ? t(linked ? 'mixtape.studio.sampleUnpin' : 'mixtape.studio.samplePin', {
        name: props.mix.resolveTrackTitle(item.track)
      })
    : t('mixtape.sampleLink.disable')
})
function toggleFollow(clip: MixtapeSampleClip) {
  const target = linkTarget.value
  if ((target || clip.followOffsetSec !== undefined) && !props.busy)
    emit('update', toggleSampleLink(clip, target?.startSec ?? 0, target?.track.id))
}
const bounce = ref<MixtapeSampleClip[]>()
const bounceSelection = computed(() =>
  items.value.map((item) => item.clip).filter((c) => props.selection.has('sample:' + c.id))
)
function splitAt(clip: MixtapeSampleClip, sec: number) {
  const row = items.value.find((r) => r.clip.id === clip.id)
  if (row) return splitStudioSample(clip, sec, sampleClipLength(clip, row.duration), row.lane)
}
function joinNear(clip: MixtapeSampleClip) {
  const lane = props.displayLanes.get(clip.id)
  if (lane === undefined) return
  const ordered = items.value
    .filter((r) => r.lane === lane)
    .map((r) => r.clip)
    .sort((a, b) => a.startSec - b.startSec)
  const index = ordered.findIndex((c) => c.id === clip.id)
  if (index < 0) return
  const next = ordered[index + 1],
    prev = ordered[index - 1]
  return (
    (next && joinStudioSamples(clip, next, lane)) || (prev && joinStudioSamples(prev, clip, lane))
  )
}
async function editClip(
  action: 'split' | 'join',
  clip: MixtapeSampleClip,
  sec = props.mix.playheadSec.value
) {
  if (props.busy || props.input.active.value || props.mix.outputRunning.value) return
  const change = action === 'join' ? joinNear(clip) : splitAt(clip, sec)
  if (!change)
    return props.notify(
      t(action === 'join' ? 'mixtape.studio.joinSampleHint' : 'mixtape.studio.splitSampleHint')
    )
  props.closeAudition()
  if (!(await props.commit(change))) return
  const id = change.samples[action === 'join' ? 0 : 1].id
  const { arrangementSelection } = props.mix
  arrangementSelection.value = new Set(['sample:' + id])
  await nextTick()
  const active = Array.from(
    plane.value?.querySelectorAll<HTMLElement>('[data-sample-id]') ?? []
  ).find((el) => el.dataset.sampleId === id)
  active?.querySelector<HTMLElement>('.sample-clip__body')?.focus({ preventScroll: true })
}
async function addPoint(clip: MixtapeSampleClip, channel: SampleCurve) {
  if (props.busy || props.input.active.value) return
  const sec = props.mix.playheadSec.value - clip.startSec
  const row = items.value.find((item) => item.clip.id === clip.id)
  if (!row || sec < 0 || sec > sampleClipLength(clip, row.duration))
    return props.notify(t('mixtape.studio.moveToSample'))
  selectedId.value = clip.id
  editingVolume.value = channel
  await nextTick()
  editors.value[0]?.insertAt(sec)
}
function clipKey(event: KeyboardEvent, clip: MixtapeSampleClip) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    (event.target instanceof Element &&
      event.target.closest('input,textarea,select,[role=combobox],[contenteditable=true]'))
  )
    return
  if (!(event.ctrlKey || event.metaKey) && Object.hasOwn(sampleCurveKeys, event.code)) {
    if (event.code === 'KeyL' ? !event.shiftKey && !editingVolume.value : event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat)
      void addPoint(clip, sampleCurveKeys[event.code as keyof typeof sampleCurveKeys])
    return
  }
  if (event.shiftKey || !(event.ctrlKey || event.metaKey) || !['KeyE', 'KeyJ'].includes(event.code))
    return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) void editClip(event.code === 'KeyJ' ? 'join' : 'split', clip)
}
const { scratchMenu, insertScratch, askSampleAction } = useSampleClipMenu(props)
async function sampleMenu(event: MouseEvent, clip: MixtapeSampleClip, track?: MixtapeTrack) {
  if (props.busy) return
  selectedId.value = clip.id
  const selectedClips = bounceSelection.value
  const response = await askSampleAction(event, clip, selectedClips, !!joinNear(clip))
  if (!response) return
  const { item, point } = response
  const current = props.clips.find((c) => c.id === clip.id)
  if (!current || props.busy) return
  if (
    item.menuName === 'mixtape.studio.removeSample' ||
    item.menuName === 'mixtape.studio.removeSelectedSamples'
  ) {
    if (item.menuName === 'mixtape.studio.removeSelectedSamples')
      void deleteStudioSamples(
        props.mix,
        selectedClips.map((c) => c.id),
        props.commit
      )
    else emit('remove', clip.id)
    return
  }
  if (
    item.menuName === 'mixtape.studio.splitSample' ||
    item.menuName === 'mixtape.studio.joinSample'
  ) {
    await editClip(
      item.menuName === 'mixtape.studio.splitSample' ? 'split' : 'join',
      current,
      point
    )
    return
  }
  if (item.menuName === 'mixtape.studio.duplicateSample') {
    const row = items.value.find((r) => r.clip.id === current.id)
    if (!row) return
    const change = sampleRepeatChange(
      current,
      row.lane,
      sampleClipLength(current, row.duration),
      props.sourceStarts.get(sampleAnchorId(current)),
      1
    )
    if (change.samples.length && (await props.commit(change))) {
      const id = change.samples[0].id
      const { arrangementSelection } = props.mix
      arrangementSelection.value = new Set(['sample:' + id])
      selectedId.value = id
    }
    return
  }
  if (item.menuName === 'mixtape.studio.resetSampleClip') {
    emit('update', resetSampleAdjustments(current))
    return
  }
  if (item.menuName === 'mixtape.studio.bounceSelected') {
    props.closeAudition()
    bounce.value = selectedClips
    return
  }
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
function changeLoopTempo(clip: MixtapeSampleClip, event: Event) {
  const field = event.target as HTMLInputElement
  const before = clip.externalSource?.quantizeBpm
  if (!before) return
  const result = quantizeSample(clip, field.valueAsNumber)
  if (result && !props.busy) emit('update', result)
  else field.value = String(before)
}
function removeSelected(event: MouseEvent | KeyboardEvent) {
  if (!selected.value || props.busy || drag) return
  if (event instanceof KeyboardEvent) {
    if (
      event.repeat ||
      (event.target instanceof Element &&
        event.target.closest('input,select,textarea,[contenteditable=true]'))
    )
      return
    if (bounceSelection.value.length > 1 && props.selection.has('sample:' + selected.value.id)) {
      void deleteStudioSamples(
        props.mix,
        bounceSelection.value.map((c) => c.id),
        props.commit
      )
      return
    }
  }
  emit('remove', selected.value.id)
}
function clearSelection(event: FocusEvent) {
  if (
    !drag &&
    (!(event.relatedTarget instanceof Node) || !plane.value?.contains(event.relatedTarget))
  )
    selectedId.value = ''
}
watch(() => [props.pxPerSec, props.visibleRows], cancel)
</script>

<template>
  <MixtapeScratchMenu
    v-if="scratchMenu"
    insert
    :anchor="scratchMenu.anchor"
    :x="scratchMenu.x"
    :y="scratchMenu.y"
    :range="{ start: 0, end: 1 }"
    @apply="insertScratch"
    @close="scratchMenu = undefined"
  />
  <MixtapeSampleBounce
    v-if="bounce"
    :mix="mix"
    :clips="bounce"
    :lanes="displayLanes"
    :commit="commit"
    @close="bounce = undefined"
  />
  <div
    v-if="items.length || input.active.value"
    ref="plane"
    class="sample-clips sample-clips--arrangement sample-clips--studio"
    :aria-label="t('mixtape.sampleParam')"
    style="--sample-row-height: var(--studio-sample-height); top: var(--studio-sample-offset)"
    @focusout="clearSelection"
  >
    <MixtapeInputWaveform
      v-if="
        input.active.value &&
        input.phase.value !== 'opening' &&
        visibleRows.includes(STUDIO_INPUT_LANE)
      "
      :input="input"
      :scale="pxPerSec"
      :top="mix.display.rowMetrics(STUDIO_INPUT_LANE)!.top"
      :height="mix.display.sampleHeight(STUDIO_INPUT_LANE)"
    />
    <div
      v-for="{ clip, track, duration, lane } in items"
      :key="clip.id"
      class="sample-clip"
      :class="{
        'is-selected': selectedId === clip.id,
        'is-volume-editing': (selectedId === clip.id && editingVolume) || fxSample?.id === clip.id,
        'arrangement-selected': selection.has('sample:' + clip.id)
      }"
      :style="styleFor(clip, duration, lane)"
      :data-sample-id="clip.id"
      :data-sample-lane="visibleLane(clip, lane)"
      @mousedown.stop
      @contextmenu.stop.prevent="sampleMenu($event, clip, track)"
      @keydown="clipKey($event, clip)"
      @keydown.esc.stop.prevent="cancel"
      @keydown.delete.exact.stop.prevent="removeSelected"
      @keydown.backspace.exact.stop.prevent="removeSelected"
    >
      <div class="sample-clip__surface">
        <MixtapeSampleWaveform
          :clip="clip"
          :source-version="`${duration}|${clip.externalSource?.filePath ?? track?.filePath}|${track?.stemReadyAt ?? ''}|${track?.stemVocalPath}|${track?.stemDrumsPath}|${track?.stemBassPath}|${track?.stemInstPath}`"
          :load-waveform="loadWaveform"
          :view="mix.display.sampleViews.get(clip.id) ?? 'full'"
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
        <template
          v-if="
            fxSample?.id === clip.id &&
            !draft &&
            fxPanel &&
            !(editingVolume && selectedId === clip.id)
          "
        >
          <MixtapeSampleFxOverlay
            :fx-panel="fxPanel"
            :fx-sample="fxSample"
            :busy="busy"
            :px-per-sec="pxPerSec"
          />
        </template>
        <MixtapeSampleVolume
          v-if="selectedId === clip.id && editingVolume && !draft"
          ref="editors"
          :clip="clip"
          :channel="editingVolume"
          :duration="sampleClipLength(clip, duration)"
          :busy="busy"
          @change="emit('update', $event)"
        />
        <MixtapeSampleFades
          :px-per-sec="pxPerSec"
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
      <MixtapeSampleViews
        v-if="
          clip.kind === 'full' &&
          sampleClipLength(clip, duration) * pxPerSec >= 164 &&
          !draft &&
          !(selectedId === clip.id && editingVolume)
        "
        :id="clip.id"
        class="sample-views-inline"
        :views="mix.display.sampleViews"
      />
      <MixtapeSamplePitch
        v-if="
          sampleClipLength(clip, duration) * pxPerSec >= 118 &&
          !draft &&
          !(selectedId === clip.id && editingVolume)
        "
        class="sample-pitch-inline"
        :clip="clip"
        :track="track"
        :busy="busy"
        :format-key="formatKey"
        @change="emit('update', $event)"
      />
      <MixtapeSampleQuickTools
        v-if="!draft && !(selectedId === clip.id && editingVolume)"
        :clip="clip"
        :lane="lane"
        :length="sampleClipLength(clip, duration)"
        :source-start="sourceStarts.get(sampleAnchorId(clip))"
        :px-per-sec="pxPerSec"
        :busy="busy"
        :commit="commit"
        @gain="emit('update', $event)"
      />
      <div v-if="selected?.id === clip.id && !draft" class="sample-clip__options" @pointerdown.stop>
        <MixtapeSampleViews
          v-if="
            clip.kind === 'full' &&
            (sampleClipLength(clip, duration) * pxPerSec < 164 || editingVolume)
          "
          :id="clip.id"
          :views="mix.display.sampleViews"
        />
        <MixtapeSamplePitch
          v-if="sampleClipLength(clip, duration) * pxPerSec < 118 || editingVolume"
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
            @keydown.stop
            @keydown.enter="($event.target as HTMLInputElement).blur()"
            @change="changeLoopTempo(clip, $event)"
          />
        </label>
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
          v-if="linkTarget || clip.followOffsetSec !== undefined"
          wrapper-tag="span"
          tag="button"
          type="button"
          class="sample-clip__link"
          :aria-disabled="busy"
          shortcut="L"
          :aria-pressed="clip.followOffsetSec !== undefined"
          :aria-label="linkHint"
          :title="linkHint"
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
  top: calc(var(--sample-top) + var(--sample-row-height) - var(--sample-height) - 3px);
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
    container-type: inline-size;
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
  &.arrangement-selected .sample-clip__body {
    background: color-mix(in srgb, var(--studio-amber) 55%, var(--bg-elev));
    color: var(--text);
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
  &:hover :deep(.sample-quick) {
    opacity: 1;
  }
  &:hover :deep(.sample-quick > span) {
    pointer-events: auto;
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
@container (max-width: 40px) {
  .sample-clip .sample-clip__trim {
    width: 4px;
    top: 11px;
  }
  .sample-clip .sample-clip__surface .sample-clip__body {
    padding-inline: 4px;
  }
  .sample-clip .sample-clip__surface :deep(.sample-fade-handle) {
    height: 9px;
    width: 8px;
  }
}
.sample-views-inline {
  position: absolute;
  top: 1px;
  right: 11px;
  z-index: 2;
}
.sample-clip:has(.sample-views-inline) .sample-clip__surface .sample-clip__body {
  padding-inline-end: 65px;
}
.sample-pitch-inline {
  position: absolute;
  top: 0;
  left: 12px;
}
.sample-clip:has(.sample-pitch-inline) .sample-clip__surface .sample-clip__body {
  padding-inline-start: 70px;
}
.sample-clip .sample-clip__surface :deep(.sample-fade-handle) {
  z-index: 5;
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
