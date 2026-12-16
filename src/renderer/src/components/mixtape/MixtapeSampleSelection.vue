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
import {
  estimateSelectionMusicalLength,
  expandSingleSnap,
  rangeDropAt,
  stepSelection,
  selectionToolbar
} from '../../composables/mixtape/studioRangeSelection'
import { formatTransitionTime } from '@shared/playerTime'
import { copyStudioRange } from '../../composables/mixtape/sampleClipboard'
import { buildSelectionClip } from '../../composables/mixtape/mixtapeSamplePlacement'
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
  region?: ReturnType<
    typeof import('../../composables/mixtape/useStudioLoopRegion').useStudioLoopRegion
  >
  splits: ReturnType<
    typeof import('../../composables/mixtape/useStudioTrackSplits').useStudioTrackSplits
  >
  quick: boolean
  playlistId: string
  item: TimelineTrackLayout
  duration: number
  scrollLeft: number
  viewportWidth: number
  enabled: boolean
  onDuplicate: (start: number, end: number) => Promise<boolean>
  onSplice: (start: number, end: number) => Promise<boolean>
  onMuteAudio?: (start: number, end: number) => boolean
  busy: boolean
  resolveBeats: (item: TimelineTrackLayout, duration: number) => number[]
}>()
const emit = defineEmits<{
  select: []
  exit: []
  stemRange: [field: StemRangeAction, start: number, end: number]
  create: [clip: MixtapeSampleClip]
  export: [clip: MixtapeSampleClip]
}>()
const { t } = useI18n()
const range = ref<{ start: number; end: number }>()
const selecting = ref(false)
const stageRef = ref<HTMLElement>()
let anchor: number | undefined
let duplicating = false
let dragging: { id: number; offset: number } | undefined
const destination = ref<ReturnType<typeof rangeDropAt>>()
function clearDrop() {
  dragging = undefined
  destination.value = undefined
}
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
const rangeDurationLabel = computed(() => {
  if (!range.value) return ''
  const spanSec = range.value.end - range.value.start
  const timeText = formatTransitionTime(spanSec)
  const musical = estimateSelectionMusicalLength(
    props.item.track.bpm ?? props.item.track.originalBpm,
    spanSec
  )
  if (!musical) return timeText
  const unitText =
    musical.unit === 'bars'
      ? t('mixtape.transitionSize.bars', { n: musical.count })
      : t('mixtape.studio.precision.beats', { n: musical.count })
  return `${timeText} · ${unitText}`
})
const audioRangeMuted = computed(() => {
  const selected = range.value
  if (!selected) return false
  return !!props.item.track.volumeMuteSegments?.some(
    (s) => s.startSec <= selected.start + 0.005 && s.endSec >= selected.end - 0.005
  )
})
const stemOptions = computed(() => [
  { value: 'cut', label: t('mixtape.studio.cutRange') },
  { value: 'clipboard', label: t('mixtape.studio.copyRange') },
  { value: 'duplicate', label: t('mixtape.studio.duplicateRange') },
  { value: 'splice', label: t('mixtape.studio.splice') },
  ...(props.onMuteAudio
    ? [
        {
          value: 'muteAudio',
          label: t(
            audioRangeMuted.value
              ? 'mixtape.studio.unmuteRangeAudio'
              : 'mixtape.studio.muteRangeAudio'
          )
        }
      ]
    : []),
  { value: 'stems', label: t('mixtape.stemsInRange') },
  { value: 'full', label: t('mixtape.sampleCopyFull') },
  ...stemShortcutKinds.map((value) => ({
    value,
    label: t('mixtape.copySelectedStem', { source: t('mixtape.sampleSources.' + value) })
  }))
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
let pointer: { id: number; first: number; beats: number[]; x: number; resize: boolean } | null =
  null
const valid = computed(
  () => range.value && range.value.end - range.value.start >= SAMPLE_MIN_LENGTH - 0.00001
)
const bounds = computed(
  () =>
    range.value && {
      start: props.item.startSec + range.value.start,
      end: props.item.startSec + range.value.end
    }
)
const listening = computed(
  () =>
    props.region?.active.value &&
    props.region.range.value?.start === bounds.value?.start &&
    props.region.range.value?.end === bounds.value?.end
)
function listen() {
  if (!props.region || !bounds.value) return
  if (listening.value) props.region.toggle()
  else props.region.listenTo(bounds.value)
  stageRef.value?.focus({ preventScroll: true })
}
const toolbar = computed(() => {
  const span = range.value
  if (!span || !props.duration) return
  const scale = props.item.width / props.duration
  return selectionToolbar(
    props.item.startX + scale * span.start - props.scrollLeft,
    scale * (span.end - span.start),
    props.viewportWidth
  )
})
const selectionStyle = computed(() =>
  range.value && props.duration
    ? {
        '--selection-origin':
          props.item.startX + (props.item.width * range.value.start) / props.duration + 'px',
        left: `${(range.value.start / props.duration) * 100}%`,
        width: `${((range.value.end - range.value.start) / props.duration) * 100}%`
      }
    : undefined
)
function localTime(event: PointerEvent, beats: number[]) {
  const rect = stageRef.value!.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  const raw = ratio * props.duration
  if (event.altKey || !beats.length) return roundSampleSec(raw)
  return roundSampleSec(
    beats.reduce((best, sec) => (Math.abs(sec - raw) < Math.abs(best - raw) ? sec : best))
  )
}
function selectionPoints() {
  const beats = props
    .resolveBeats(props.item, props.duration)
    .map((beat) => beat - props.item.startSec)
    .filter((beat) => beat >= 0 && beat <= props.duration)
  return [0, ...beats, props.duration]
}
function begin(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || props.busy || !props.duration) return
  stemMenu.value = false
  emit('select')
  const stage = stageRef.value
  if (!stage) return
  stage.focus({ preventScroll: true })
  stage.setPointerCapture(event.pointerId)
  const time = localTime(event, [])
  const edge = (event.target as HTMLElement)?.dataset?.rangeHandle
  const fixed =
    range.value &&
    (edge === 'start' ? range.value.end : edge === 'end' ? range.value.start : undefined)
  if (
    fixed === undefined &&
    event.altKey &&
    !event.shiftKey &&
    valid.value &&
    range.value &&
    time >= range.value.start &&
    time <= range.value.end
  ) {
    dragging = { id: event.pointerId, offset: time - range.value.start }
    return
  }
  const beats = selectionPoints()
  const first = fixed ?? (event.shiftKey && anchor !== undefined ? anchor : localTime(event, beats))
  anchor = first
  pointer = {
    id: event.pointerId,
    first,
    beats,
    x: event.clientX,
    resize: fixed !== undefined
  }
  if (fixed === undefined) range.value = { start: first, end: first }
  selecting.value = true
}
function move(event: PointerEvent) {
  if (dragging?.id === event.pointerId && range.value) {
    destination.value = rangeDropAt(
      event,
      dragging.offset,
      range.value.end - range.value.start,
      props.item.width / props.duration
    )
    return
  }
  if (pointer?.id !== event.pointerId) return
  const snapped = localTime(event, pointer.beats)
  if (
    pointer.resize &&
    (Math.abs(event.clientX - pointer.x) < 1 ||
      Math.abs(snapped - pointer.first) < SAMPLE_MIN_LENGTH)
  )
    return
  const time =
    event.altKey || pointer.resize
      ? snapped
      : expandSingleSnap(pointer.first, snapped, event.clientX - pointer.x, pointer.beats)
  range.value = { start: Math.min(pointer.first, time), end: Math.max(pointer.first, time) }
}
function end(event: PointerEvent) {
  if (dragging?.id === event.pointerId) {
    move(event)
    const span = range.value,
      drop = destination.value
    clearDrop()
    if (drop && span && !props.busy) {
      const clip = buildSelectionClip(props.item, span, 'full')
      emit('create', {
        ...clip,
        startSec: drop.startSec,
        laneIndex: drop.laneIndex,
        followOffsetSec: roundSampleSec(drop.startSec - props.item.startSec)
      })
      cancel()
    }
    return
  }
  if (pointer?.id !== event.pointerId) return
  const click =
    !pointer.resize && !event.shiftKey && !event.altKey && Math.abs(event.clientX - pointer.x) < 4
  move(event)
  pointer = null
  selecting.value = false
  if (!valid.value) range.value = undefined
  if (click && props.item.track.studioSplitPoints?.length) {
    const visible = props.splits.clock(props.item).display(props.item.track.studioSplitPoints)
    props.splits.choose(props.item, visible, localTime(event, []))
  }
}
function cancel() {
  clearDrop()
  anchor = undefined
  pointer = null
  selecting.value = false
  range.value = undefined
  stemMenu.value = false
}
watch(
  () => props.splits.request.value,
  (requested) => {
    const id = props.item.track.id
    if (requested?.id !== id) return
    props.splits.consume(id)
    cancel()
    if (requested.pointer && props.enabled) {
      const start = requested.pointer
      void nextTick(() => {
        if (!stageRef.value || !props.enabled) return
        try {
          begin(start)
        } catch (error) {
          // A short tap can be released before the range layer has mounted.
          if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
          anchor = localTime(start, selectionPoints())
        }
      })
      return
    }
    if (!requested.span || !props.enabled) return
    anchor = requested.span.start
    range.value = requested.span
    void nextTick(() => stageRef.value?.focus({ preventScroll: true }))
  },
  { immediate: true, flush: 'post' }
)
function openSelectionAction(event: MouseEvent) {
  if (!valid.value) return
  event.preventDefault()
  event.stopPropagation()
  switchMenu(false)
}
function optionShortcut(value: unknown) {
  if (value === 'cut') return formatChord('Mod+X')
  if (value === 'duplicate') return formatChord('Mod+D')
  if (value === 'splice') return 'Del'
  if (value === 'clipboard') return formatChord('Mod+C')
  if (value === 'muteAudio') return 'M'
  if (value === 'stems') return 'S'
  if (value === 'full') return formatChord(rangeShortcut)
  const index = stemShortcutKinds.findIndex((kind) => kind === value)
  return index < 0 ? '' : formatChord(stemChord(index))
}
function nudgeWholeSelection(direction: -1 | 1, coarse = false) {
  if (!range.value || !valid.value || !props.duration) return
  const points = selectionPoints()
  if (points.length < 2) return
  const span = roundSampleSec(range.value.end - range.value.start)
  let curIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < points.length; i++) {
    const dist = Math.abs(points[i] - range.value.start)
    if (dist < bestDist) {
      bestDist = dist
      curIdx = i
    }
  }
  const step = direction * (coarse ? 4 : 1)
  const targetIdx = Math.max(0, Math.min(points.length - 1, curIdx + step))
  const nextStart = roundSampleSec(Math.max(0, Math.min(props.duration - span, points[targetIdx])))
  const nextEnd = roundSampleSec(Math.min(props.duration, nextStart + span))
  if (Math.abs(nextStart - range.value.start) < 0.00001) return
  const follow = listening.value
  anchor = nextStart
  range.value = { start: nextStart, end: nextEnd }
  if (follow && props.region && bounds.value) {
    props.region.change(bounds.value)
  }
}
function extractShortcut(event: KeyboardEvent) {
  if (event.key === 'Escape' && (props.quick || range.value || pointer || dragging)) {
    event.preventDefault()
    event.stopPropagation()
    cancel()
    if (props.quick) emit('exit')
    return
  }
  if (
    !props.enabled ||
    props.busy ||
    selecting.value ||
    event.defaultPrevented ||
    event.isComposing ||
    dragging ||
    event.target !== event.currentTarget
  )
    return
  if (event.shiftKey) {
    if (
      anchor === undefined ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
    )
      return
    event.preventDefault()
    event.stopPropagation()
    const next = stepSelection(
      anchor,
      range.value,
      event.key === 'ArrowLeft' ? -1 : 1,
      selectionPoints()
    )
    if (next === range.value) return
    const follow = listening.value
    range.value = next
    if (follow && props.region) {
      if (bounds.value) props.region.change(bounds.value)
      else props.region.clear()
      stageRef.value?.focus({ preventScroll: true })
    }
    if (next) {
      const edge = next.start === anchor ? 'end' : 'start'
      void nextTick(() =>
        stageRef.value
          ?.querySelector('[data-range-handle=' + edge + ']')
          ?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      )
    }
    return
  }
  const command = isMac.value ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (command && !event.altKey && event.code === 'KeyA') {
    event.preventDefault()
    event.stopPropagation()
    anchor = 0
    range.value = { start: 0, end: props.duration }
    return
  }
  if (!valid.value) return
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    event.stopPropagation()
    nudgeWholeSelection(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    return
  }
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    (event.code === 'Space' || event.key === ' ') &&
    props.region
  ) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) listen()
    return
  }
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat) {
    if (event.code === 'KeyE') {
      event.preventDefault()
      event.stopPropagation()
      exportSelection()
      return
    }
    if (event.code === 'KeyM' && props.onMuteAudio) {
      event.preventDefault()
      event.stopPropagation()
      create('muteAudio')
      return
    }
    if (event.code === 'KeyS') {
      event.preventDefault()
      event.stopPropagation()
      switchMenu(true)
      return
    }
  }
  if (command && !event.altKey && (event.code === 'KeyD' || event.code === 'KeyX')) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) create(event.code === 'KeyD' ? 'duplicate' : 'cut')
    return
  }
  if (
    ['Delete', 'Backspace'].includes(event.key) &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) void splice()
    return
  }
  const index = /^Digit[1-6]$/.test(event.code) ? Number(event.code.slice(-1)) - 1 : -1
  const stem = stemShortcutKinds[index]
  const kind =
    command && !event.altKey && event.code === 'KeyL'
      ? 'full'
      : ((command && !event.altKey) || (event.altKey && !event.ctrlKey && !event.metaKey)) && !!stem
        ? stem
        : null
  if (!kind) return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) create(kind)
}
async function splice() {
  const selected = range.value
  if (
    selected &&
    !props.busy &&
    (await props.onSplice(selected.start, selected.end)) &&
    range.value === selected
  )
    cancel()
}
function copyRange(event?: ClipboardEvent) {
  if (props.enabled && !props.busy && valid.value && range.value)
    return copyStudioRange(
      props.playlistId,
      buildSelectionClip(props.item, range.value, 'full'),
      event
    )
}
async function duplicate() {
  const span = range.value
  if (!span || !valid.value || props.busy || duplicating) return
  duplicating = true
  try {
    if (await props.onDuplicate(span.start, span.end)) {
      await nextTick()
      stageRef.value?.focus({ preventScroll: true })
    }
  } finally {
    duplicating = false
  }
}
function create(kind: unknown) {
  if (kind === 'duplicate') return void duplicate()
  if (kind === 'cut') {
    if (copyRange()) void splice()
    return
  }
  if (kind === 'clipboard') {
    copyRange()
    return
  }
  if (kind === 'splice') {
    void splice()
    return
  }
  if (kind === 'muteAudio') {
    if (valid.value && range.value && !props.busy && props.onMuteAudio) {
      props.onMuteAudio(range.value.start, range.value.end)
      cancel()
    }
    return
  }
  if (kind === 'stems' || kind === 'back') {
    switchMenu(kind === 'stems')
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
  emit('create', buildSelectionClip(props.item, range.value, kind as MixtapeSampleClip['kind']))
  cancel()
}
watch(
  [range, valid, () => props.enabled, selecting, () => props.item.track.id],
  ([span, ok, enabled, draggingRange, id], _, cleanup) => {
    if (!span || !ok || !enabled || draggingRange) return
    const active = props.splits.active
    const entry = {
      id,
      span,
      run: (action: string) => {
        if (!props.enabled || props.busy || range.value !== span) return
        stageRef.value?.focus({ preventScroll: true })
        if (action === 'listen') listen()
        else if (action === 'export') exportSelection()
        else create(action)
      }
    }
    active.value = entry
    cleanup(() => {
      if (active.value === entry) active.value = undefined
    })
  },
  { immediate: true }
)
function exportSelection() {
  if (props.busy || !valid.value || !range.value) return
  emit('export', buildSelectionClip(props.item, range.value, 'full'))
}
function nudgeHandleWheel(edge: 'start' | 'end', event: WheelEvent) {
  if (!props.enabled || props.busy || selecting.value || !range.value || !valid.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const points = selectionPoints()
  if (points.length < 2) return
  const current = range.value[edge]
  let currentIndex = 0
  let bestDist = Infinity
  for (let i = 0; i < points.length; i++) {
    const dist = Math.abs(points[i] - current)
    if (dist < bestDist) {
      bestDist = dist
      currentIndex = i
    }
  }
  const step = (delta > 0 ? 1 : -1) * (event.shiftKey ? 4 : 1)
  const targetIndex = Math.max(0, Math.min(points.length - 1, currentIndex + step))
  let nextVal = points[targetIndex]
  if (edge === 'start') {
    const maxStart = range.value.end - SAMPLE_MIN_LENGTH
    if (nextVal > maxStart) {
      const clamped = points.filter((p) => p <= maxStart).at(-1)
      if (clamped === undefined) return
      nextVal = clamped
    }
  } else {
    const minEnd = range.value.start + SAMPLE_MIN_LENGTH
    if (nextVal < minEnd) {
      const clamped = points.find((p) => p >= minEnd)
      if (clamped === undefined) return
      nextVal = clamped
    }
  }
  if (Math.abs(nextVal - current) < 0.00001) return
  const follow = listening.value
  anchor = edge === 'start' ? range.value.end : range.value.start
  range.value =
    edge === 'start'
      ? { start: nextVal, end: range.value.end }
      : { start: range.value.start, end: nextVal }
  if (follow && props.region && bounds.value) {
    props.region.change(bounds.value)
  }
}
watch(
  [() => props.item.track.studioCuts, () => props.item.track.loopSegments, () => props.duration],
  () => {
    if (!duplicating) cancel()
  }
)
watch(
  () => props.enabled,
  (active) => {
    if (!active) cancel()
  }
)
</script>

<template>
  <div
    ref="stageRef"
    class="sample-selection"
    :data-quick-range="quick || undefined"
    tabindex="-1"
    :aria-label="t('mixtape.sampleSelectionHint')"
    @copy="copyRange"
    @cut="copyRange($event) && splice()"
    @pointerdown.stop.prevent="begin"
    @pointermove.stop="move"
    @pointerup.stop="end"
    @pointercancel="cancel"
    @lostpointercapture="clearDrop"
    @mousedown.stop
    @contextmenu="openSelectionAction"
    @dblclick.stop="valid && !selecting && region && listen()"
    @keydown="extractShortcut"
  >
    <Teleport v-if="destination" to="body">
      <div class="range-copy-preview" :style="destination.style">
        {{ formatTransitionTime(destination.startSec) }}
      </div>
    </Teleport>
    <div v-if="range" class="sample-selection__range" :style="selectionStyle">
      <template v-if="valid">
        <i
          data-range-handle="start"
          aria-hidden="true"
          @wheel.prevent.stop="nudgeHandleWheel('start', $event)"
        ></i>
        <i
          data-range-handle="end"
          aria-hidden="true"
          @wheel.prevent.stop="nudgeHandleWheel('end', $event)"
        ></i>
        <output v-if="toolbar?.visible" class="range-duration" :class="{ pinned: !selecting }">{{
          rangeDurationLabel
        }}</output>
      </template>
      <div
        v-if="valid && !selecting && !destination && toolbar"
        class="sample-selection__actions"
        :class="{ beside: toolbar.beside }"
        :style="{ left: toolbar.offset + 'px', visibility: toolbar.visible ? 'visible' : 'hidden' }"
        @pointerdown.stop
        @pointerup.stop
        @mousedown.stop
        @click.stop
      >
        <bubbleBoxTrigger
          v-if="region"
          tag="button"
          type="button"
          wrapper-tag="span"
          class="sample-selection__export"
          :disabled="busy"
          :title="t('mixtape.studio.listenPhrase')"
          :aria-label="t('mixtape.studio.listenPhrase')"
          :aria-pressed="listening"
          shortcut="Space"
          data-selection-action="play"
          @click="listen"
        >
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
            <path :d="listening ? 'M4 4H12V12H4Z' : 'M4 2L14 8L4 14Z'" fill="currentColor" />
          </svg>
        </bubbleBoxTrigger>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          class="sample-selection__export"
          :disabled="busy"
          :title="t('mixtape.studio.duplicateRange')"
          :aria-label="t('mixtape.studio.duplicateRange')"
          :shortcut="formatChord('Mod+D')"
          data-selection-action="duplicate"
          @click="duplicate"
        >
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
            <path
              d="M4 11H2V2h9v2M5 5h9v9H5ZM7 9.5h5M9.5 7v5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
            />
          </svg>
        </bubbleBoxTrigger>
        <BaseSelect
          ref="select"
          :model-value="null"
          :options="stemMenu ? processingOptions : stemOptions"
          :width="toolbar.selectWidth"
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
          shortcut="E"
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
.range-copy-preview {
  position: fixed;
  z-index: 3000;
  box-sizing: border-box;
  pointer-events: none;
  overflow: hidden;
  white-space: nowrap;
  padding: 3px 6px;
  background: color-mix(in srgb, var(--accent) 22%, var(--bg-elev));
  border: 1px dashed var(--accent);
  color: var(--text);
  font: 10px var(--font-mono, monospace);
}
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
  --view-start: calc(var(--timeline-scroll-left) - var(--selection-origin));
  --view-end: calc(var(--view-start) + var(--timeline-viewport-width));
  --center: calc((max(0px, var(--view-start)) + min(100%, var(--view-end))) / 2);
  border-inline: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  pointer-events: none;
}
[data-range-handle] {
  position: absolute;
  bottom: 0;
  top: 0;
  width: 7px;
  pointer-events: auto;
  cursor: ew-resize;
  background: color-mix(in srgb, var(--accent) 30%, transparent);
}
[data-range-handle]:hover {
  background: var(--accent);
}
[data-range-handle='start'] {
  left: -3px;
}
[data-range-handle='end'] {
  right: -3px;
}
.range-duration {
  position: absolute;
  left: clamp(calc(var(--view-start) + 42px), var(--center), calc(var(--view-end) - 42px));
  top: calc(50% - 9px);
  transform: translateX(-50%);
  color: var(--text);
  background: var(--bg-elev);
  padding: 2px 6px;
  white-space: nowrap;
  font: 11px var(--font-mono, monospace);
}
.sample-selection__actions {
  display: flex;
  align-items: stretch;
  gap: 3px;
  position: absolute;
  top: 2px;
  pointer-events: auto;
}
.sample-selection__actions.beside {
  top: 50%;
  transform: translateY(-50%);
}
.range-duration.pinned {
  top: auto;
  bottom: 1px;
  padding: 1px 4px;
  border-radius: 2px;
  color: var(--text);
  background: var(--bg-elev);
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
  height: 28px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text);
  background: var(--bg-elev);
  cursor: pointer;
}
.sample-selection__export[aria-pressed='true'],
.sample-selection__export:hover:enabled,
.sample-selection__export:focus-visible {
  color: var(--accent);
  border-color: currentColor;
}
</style>
