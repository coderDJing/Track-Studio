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
import {
  DEFAULT_INPUT_DUCK_DB,
  STUDIO_INPUT_LANE,
  type ArrangementChanges,
  type SampleCurve,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../../composables/useMixtape'
import MixtapeSampleBounce from './MixtapeSampleBounce.vue'
import MixtapeInputWaveform from './MixtapeInputWaveform.vue'
import type { useStudioInputRecorder } from '../../composables/mixtape/useStudioInputRecorder'
import MixtapeSampleBackingSwap from './MixtapeSampleBackingSwap.vue'
import MixtapeSampleClipToolbar from './MixtapeSampleClipToolbar.vue'
import { splitStudioSample, joinStudioSamples } from '../../composables/mixtape/studioSampleSplit'
import { planVoiceoverAutoFit } from '../../composables/mixtape/studioVoiceoverFit'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { TIMELINE_SIDE_PADDING_PX } from '@renderer/composables/mixtape/constants'
import {
  deleteStudioSamples,
  toggleArrangementSelection
} from '../../composables/mixtape/arrangementGestures'
import {
  toggleSampleLink,
  sampleAnchorId,
  sampleLinkTarget
} from '@renderer/composables/mixtape/mixtapeSampleLinks'
import {
  computeSampleClipDragEdit,
  computeSampleClipKeyboardEdit,
  formatSampleClipDisplayTitle,
  formatSampleClipDragReadout,
  stepSampleCurveChannel,
  type SampleClipDragMode as DragMode
} from '../../composables/mixtape/sampleClipDragMath'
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
watch(selectedId, () => {
  editingVolume.value = ''
})
const draft = ref<{
  baseClip: MixtapeSampleClip
  clip: MixtapeSampleClip
  baseLane: number
  displayLane: number
  mode: DragMode
}>()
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
  return formatSampleClipDisplayTitle(clip, track, (kind) => t('mixtape.sampleSources.' + kind))
}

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
  const edited = computeSampleClipDragEdit({
    clip,
    duration,
    mode,
    lane,
    displayLane,
    distanceX,
    pxPerSec: px,
    freeSnap: event.altKey || event.ctrlKey || event.metaKey,
    snapSec: props.snapSec,
    sourceStarts: props.sourceStarts
  })
  draft.value = { baseClip: clip, clip: edited, baseLane: lane, displayLane, mode }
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
function resetGain() {
  if (!selected.value || props.busy || selected.value.gainDb === 0) return
  emit('update', { ...selected.value, gainDb: 0 })
}
function dragReadout(clip: MixtapeSampleClip, duration: number) {
  const current = draft.value
  if (!current || current.clip.id !== clip.id) return ''
  return formatSampleClipDragReadout({
    baseClip: current.baseClip,
    draftClip: current.clip,
    duration,
    mode: current.mode,
    baseLane: current.baseLane,
    displayLane: current.displayLane
  })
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
async function duplicateClipInPlace(clip: MixtapeSampleClip) {
  if (props.busy || props.input.active.value || props.mix.outputRunning.value) return
  const current = props.clips.find((c) => c.id === clip.id)
  if (!current) return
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
}
async function autoFitVoiceover(clip: MixtapeSampleClip) {
  if (props.busy || props.input.active.value || props.mix.outputRunning.value) return
  const plan = planVoiceoverAutoFit({
    clipId: clip.id,
    rows: props.mix.laneTracks.value.flat(),
    clips: props.clips,
    rawClips: props.mix.sampleClips.rawClips.value,
    durationOf: props.durationOf,
    sourceDurationOf: props.mix.resolveTrackSourceDurationSeconds,
    snapSec: props.snapSec
  })
  if (!plan) {
    props.notify(t('mixtape.studio.voiceoverAutoFitNone'))
    return
  }
  props.closeAudition()
  if (await props.commit(plan.change)) {
    selectedId.value = clip.id
    props.notify(
      t('mixtape.studio.voiceoverAutoFitDone', {
        sec: plan.pushedSec.toFixed(1),
        duck: plan.duckDb
      })
    )
  }
}
function stepClipFocus(clipId: string, direction: -1 | 1) {
  const ordered = [...items.value].sort((a, b) => a.clip.startSec - b.clip.startSec)
  if (ordered.length < 2) return
  const curIdx = ordered.findIndex((entry) => entry.clip.id === clipId)
  if (curIdx < 0) return
  const target = ordered[(curIdx + direction + ordered.length) % ordered.length]
  if (!target) return
  selectedId.value = target.clip.id
  const el = Array.from(plane.value?.querySelectorAll<HTMLElement>('[data-sample-id]') ?? []).find(
    (node) => node.dataset.sampleId === target.clip.id
  )
  const body = el?.querySelector<HTMLElement>('.sample-clip__body')
  body?.focus({ preventScroll: true })
  el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
function clipKey(event: KeyboardEvent, clip: MixtapeSampleClip) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancel()
    return
  }
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    (event.key === 'Delete' || event.key === 'Backspace') &&
    !(
      event.target instanceof Element &&
      event.target.closest('input,textarea,select,[role=combobox],[contenteditable=true]')
    )
  ) {
    event.preventDefault()
    event.stopPropagation()
    removeSelected(event)
    return
  }
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    (event.target instanceof Element &&
      event.target.closest('input,textarea,select,[role=combobox],[contenteditable=true]'))
  )
    return
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !editingVolume.value &&
    !props.busy &&
    !drag &&
    event.target instanceof HTMLElement &&
    (event.target.classList.contains('sample-clip__body') ||
      event.target.classList.contains('sample-clip__trim'))
  ) {
    const isTrimLeft = event.target.classList.contains('sample-clip__trim--left')
    const isTrimRight = event.target.classList.contains('sample-clip__trim--right')
    const editMode: DragMode = isTrimLeft ? 'left' : isTrimRight ? 'right' : 'move'
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'PageUp' ||
      event.key === 'PageDown' ||
      (editMode === 'move' && (event.key === 'ArrowUp' || event.key === 'ArrowDown'))
    ) {
      const row = items.value.find((entry) => entry.clip.id === clip.id)
      if (row) {
        const isPage = event.key === 'PageUp' || event.key === 'PageDown'
        const isHoriz = event.key === 'ArrowLeft' || event.key === 'ArrowRight' || isPage
        const baseStep = isPage ? (editMode === 'move' ? 1 : 0.5) : event.shiftKey ? 0.02 : 0.1
        const dir = event.key === 'ArrowRight' || event.key === 'PageUp' ? 1 : -1
        const deltaLane = !isHoriz && editMode === 'move' ? (event.key === 'ArrowDown' ? 1 : -1) : 0
        const edited = computeSampleClipKeyboardEdit({
          clip,
          duration: row.duration,
          mode: editMode,
          deltaSec: isHoriz ? dir * baseStep : 0,
          deltaLane,
          currentLane: row.lane,
          sourceStarts: props.sourceStarts
        })
        if (edited) {
          event.preventDefault()
          event.stopPropagation()
          selectedId.value = clip.id
          emit('update', edited)
        }
      }
      return
    }
  }
  if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.repeat) {
    if (
      (event.key === '[' || event.key === ']') &&
      !editingVolume.value &&
      event.target instanceof HTMLElement &&
      event.target.classList.contains('sample-clip__body')
    ) {
      event.preventDefault()
      event.stopPropagation()
      stepClipFocus(clip.id, event.key === ']' ? 1 : -1)
      return
    }
    if (
      event.code === 'KeyC' &&
      event.target instanceof HTMLElement &&
      event.target.classList.contains('sample-clip__body')
    ) {
      event.preventDefault()
      event.stopPropagation()
      selectedId.value = clip.id
      editingVolume.value = stepSampleCurveChannel(editingVolume.value, 1, true)
      return
    }
    if (
      (event.code === 'Space' || event.key === ' ') &&
      event.target instanceof HTMLElement &&
      (event.target.classList.contains('sample-clip__body') ||
        event.target.classList.contains('sample-clip__trim'))
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (props.mix.transportPlaying.value) props.mix.handleTransportStop()
      else playClip(clip)
      return
    }
    if ((event.key === '0' || event.key === 'Home') && !editingVolume.value) {
      event.preventDefault()
      event.stopPropagation()
      selectedId.value = clip.id
      resetGain()
      return
    }
    if (event.code === 'KeyL' && !editingVolume.value) {
      selectedId.value = clip.id
      if (linkTarget.value || clip.followOffsetSec !== undefined) {
        event.preventDefault()
        event.stopPropagation()
        toggleFollow(clip)
        return
      }
    }
    if (event.code === 'KeyX' && !editingVolume.value && fxPanel) {
      event.preventDefault()
      event.stopPropagation()
      selectedId.value = clip.id
      fxPanel.open(clip.id)
      return
    }
    if (event.code === 'KeyA' && !editingVolume.value) {
      event.preventDefault()
      event.stopPropagation()
      selectedId.value = clip.id
      void autoFitVoiceover(clip)
      return
    }
  }
  if (!(event.ctrlKey || event.metaKey) && Object.hasOwn(sampleCurveKeys, event.code)) {
    if (event.code === 'KeyL' ? !event.shiftKey && !editingVolume.value : event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat)
      void addPoint(clip, sampleCurveKeys[event.code as keyof typeof sampleCurveKeys])
    return
  }
  if (!event.shiftKey && (event.ctrlKey || event.metaKey) && event.code === 'KeyD') {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) void duplicateClipInPlace(clip)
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
  if (item.menuName === 'mixtape.studio.voiceoverAutoFit') {
    await autoFitVoiceover(current)
    return
  }
  if (item.menuName === 'mixtape.studio.duplicateSample') {
    await duplicateClipInPlace(current)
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
function playClip(clip: MixtapeSampleClip) {
  if (props.busy || drag) return
  selectedId.value = clip.id
  props.closeAudition()
  void props.mix.startTransportFrom(Math.max(0, clip.startSec))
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
    >
      <div class="sample-clip__surface">
        <span v-if="dragReadout(clip, duration)" class="sample-clip__drag-readout">{{
          dragReadout(clip, duration)
        }}</span>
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
          @dblclick.stop="playClip(clip)"
          @pointermove="move"
          @pointerup="end"
          @pointercancel="cancel"
          @lostpointercapture="cancel"
          ><span>{{ clipTitle(clip, track) }}</span
          ><em
            v-if="
              visibleLane(clip, lane) === STUDIO_INPUT_LANE &&
              (clip.duckDb ?? DEFAULT_INPUT_DUCK_DB) > 0 &&
              sampleClipLength(clip, duration) * pxPerSec >= 72
            "
            class="sample-clip__duck-pill"
            >−{{ clip.duckDb ?? DEFAULT_INPUT_DUCK_DB }}dB</em
          ></bubbleBoxTrigger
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
      <MixtapeSampleClipToolbar
        v-if="selected?.id === clip.id && !draft"
        :clip="clip"
        :track="track"
        :lane="visibleLane(clip, lane)"
        :clip-width-px="sampleClipLength(clip, duration) * pxPerSec"
        :busy="busy"
        :rendering-swap="!!renderingSwap"
        :swap-error="swapError === clip.id"
        :can-toggle-link="!!linkTarget || clip.followOffsetSec !== undefined"
        :link-hint="linkHint"
        :editing-volume="editingVolume"
        :sample-views="mix.display.sampleViews"
        :format-key="formatKey"
        @update="emit('update', $event)"
        @update:editing-volume="editingVolume = $event"
        @move-backing-swap="moveBackingSwap(clip, $event)"
        @toggle-follow="toggleFollow(clip)"
        @auto-fit="autoFitVoiceover(clip)"
        @remove="removeSelected($event)"
      />
    </div>
  </div>
</template>

<style scoped lang="scss" src="./MixtapeSampleClips.scss"></style>
