<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  readStudioSourceGrid,
  studioSourceGridRevision,
  type StudioSourceGrid
} from '@shared/mixtapeStudioSourceGrid'
import {
  adjustStudioGridSingleBeat,
  inspectStudioBeatAtSourceSec,
  resolveSingleBeatDragBounds,
  setStudioGridDownbeatAtSourceSec,
  setStudioGridFixedBpm,
  shiftStudioGridFromBeat,
  shiftWholeStudioGrid
} from '@shared/studioInlineBeatGridEdit'
import { STUDIO_DRAW_BEATS_ZOOM, studioGridDetail } from '../../composables/mixtape/constants'
import { buildTrackRuntimeTempoSnapshot } from '../../composables/mixtape/trackRuntimeTempoSnapshot'
import type { MixtapeTrack, TimelineTrackLayout } from '../../composables/mixtape/types'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

type DragMode = 'single' | 'fromHere' | 'whole'

type BeatTick = {
  key: string
  sec: number
  sourceSec: number
  level: 'downbeat' | 'beat'
  leftPct: number
  leftPx: number
}

type DragState = {
  pointerId: number
  startClientX: number
  tick: BeatTick
  mode: DragMode
  moved: boolean
  deltaSourceSec: number
  targetLocalSec: number
  percentText: string
}

type PopoverState = {
  sourceSec: number
  localSec: number
  clientX: number
  clientY: number
}

const MIN_BEAT_SPACING_PX = 14
const DRAG_THRESHOLD_PX = 4
const POPOVER_WIDTH = 276
const POPOVER_HEIGHT = 270
const VIEWPORT_PAD = 8

const props = defineProps<{
  item: TimelineTrackLayout
  sourceDurationSec: number
  renderZoom: number
  scrollLeft: number
  viewportWidth: number
  enabled: boolean
  busy: boolean
  originalGrid?: StudioSourceGrid
  onChangeGrid: (
    track: MixtapeTrack,
    next: StudioSourceGrid,
    kind: 'edit' | 'reset'
  ) => Promise<boolean>
  onOpenFullEditor: (trackId: string) => void
}>()

const { t } = useI18n()
const stageRef = ref<HTMLElement>()
const popoverRef = ref<HTMLElement>()
const hoveredKey = ref('')
const drag = shallowRef<DragState>()
const popover = ref<PopoverState | null>(null)
const bpmInput = ref('')

const currentGrid = computed(() => readStudioSourceGrid(props.item.track))

const canReset = computed(() => {
  if (!props.originalGrid || !currentGrid.value) return false
  return (
    studioSourceGridRevision(props.originalGrid) !== studioSourceGridRevision(currentGrid.value)
  )
})

const inViewport = computed(() => {
  if (!props.enabled || props.renderZoom < STUDIO_DRAW_BEATS_ZOOM) return false
  if (!currentGrid.value || props.sourceDurationSec <= 0 || props.item.width <= 0) return false
  const left = props.item.startX
  const right = left + props.item.width
  return right >= props.scrollLeft - 80 && left <= props.scrollLeft + props.viewportWidth + 80
})

const snapshot = computed(() => {
  if (!inViewport.value) return null
  return buildTrackRuntimeTempoSnapshot({
    track: props.item.track,
    sourceDurationSec: props.sourceDurationSec,
    zoom: studioGridDetail(props.renderZoom)
  })
})

const visibleTicks = computed<BeatTick[]>(() => {
  const snap = snapshot.value
  if (!snap || snap.durationSec <= 0 || props.item.width <= 0) return []
  const lines = snap.visibleGridLines
  if (!lines.length) return []

  const pxPerSec = props.item.width / snap.durationSec
  const minVisibleSec = Math.max(0, (props.scrollLeft - props.item.startX - 80) / pxPerSec)
  const maxVisibleSec = Math.min(
    snap.durationSec,
    (props.scrollLeft + props.viewportWidth - props.item.startX + 80) / pxPerSec
  )

  const filtered: BeatTick[] = []
  let lastPx = Number.NEGATIVE_INFINITY
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.sec < minVisibleSec || line.sec > maxVisibleSec) continue
    const leftPx = line.sec * pxPerSec
    if (leftPx - lastPx < MIN_BEAT_SPACING_PX && line.level !== 'downbeat') continue
    lastPx = leftPx
    filtered.push({
      key: `${i}:${line.sourceSec.toFixed(4)}`,
      sec: line.sec,
      sourceSec: line.sourceSec,
      level: line.level,
      leftPct: (line.sec / snap.durationSec) * 100,
      leftPx
    })
  }
  return filtered
})

const activeHoverTick = computed(() => {
  if (drag.value) return drag.value.tick
  if (hoveredKey.value) {
    return visibleTicks.value.find((tick) => tick.key === hoveredKey.value) ?? null
  }
  if (popover.value) {
    return (
      visibleTicks.value.reduce<BeatTick | null>((best, tick) => {
        const dist = Math.abs(tick.sourceSec - popover.value!.sourceSec)
        if (dist > 0.08) return best
        if (!best || dist < Math.abs(best.sourceSec - popover.value!.sourceSec)) return tick
        return best
      }, null) ?? null
    )
  }
  return null
})

const popoverBeatInfo = computed(() => {
  if (!popover.value || !currentGrid.value) return null
  return inspectStudioBeatAtSourceSec(
    currentGrid.value.beatGridMap,
    popover.value.sourceSec,
    props.sourceDurationSec
  )
})

const popoverStyle = computed(() => {
  const state = popover.value
  if (!state) return undefined
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720
  const maxW = Math.min(POPOVER_WIDTH, vw - VIEWPORT_PAD * 2)
  const left = Math.max(VIEWPORT_PAD, Math.min(vw - maxW - VIEWPORT_PAD, state.clientX - maxW / 2))
  const preferAbove = state.clientY - POPOVER_HEIGHT - 16 >= VIEWPORT_PAD
  const top = preferAbove
    ? Math.max(VIEWPORT_PAD, state.clientY - POPOVER_HEIGHT - 14)
    : Math.min(vh - POPOVER_HEIGHT - VIEWPORT_PAD, state.clientY + 14)
  return {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(maxW)}px`
  }
})

const dragTargetPct = computed(() => {
  const state = drag.value
  const snap = snapshot.value
  if (!state || !state.moved || !snap || snap.durationSec <= 0) return null
  return Math.max(0, Math.min(100, (state.targetLocalSec / snap.durationSec) * 100))
})

const dragBadgeText = computed(() => {
  const state = drag.value
  if (!state || !state.moved) return ''
  const ms = Math.round(state.deltaSourceSec * 1000)
  const signedMs = `${ms >= 0 ? '+' : ''}${ms} ms`
  if (state.mode === 'whole') {
    return `${t('mixtape.studio.inlineGridModeWhole')} ${signedMs}`
  }
  if (state.mode === 'fromHere') {
    return `${t('mixtape.studio.inlineGridModeFromHere')} ${signedMs}`
  }
  return state.percentText
    ? `${t('mixtape.studio.inlineGridModeSingle')} ${signedMs} (${state.percentText})`
    : `${t('mixtape.studio.inlineGridModeSingle')} ${signedMs}`
})

function resolveDragMode(event: PointerEvent): DragMode {
  if (event.altKey) return 'whole'
  if (event.shiftKey) return 'fromHere'
  return 'single'
}

function closePopover() {
  popover.value = null
}

function syncBpmInput() {
  const bpm = popoverBeatInfo.value?.bpm
  bpmInput.value = typeof bpm === 'number' && Number.isFinite(bpm) ? bpm.toFixed(2) : ''
}

function handleBpmWheel(event: WheelEvent) {
  if (props.busy) return
  const parsed = Number(bpmInput.value)
  const base = Number.isFinite(parsed) && parsed > 0 ? parsed : (popoverBeatInfo.value?.bpm ?? 120)
  const step = event.shiftKey ? 0.1 : 1
  const next = Math.max(
    20,
    Math.min(300, Math.round((base + (event.deltaY < 0 ? step : -step)) * 100) / 100)
  )
  bpmInput.value = next.toFixed(2)
}

watch(popoverBeatInfo, () => {
  if (popover.value) syncBpmInput()
})

watch(
  () => [props.enabled, props.item.track.id, props.renderZoom < STUDIO_DRAW_BEATS_ZOOM],
  () => {
    drag.value = undefined
    closePopover()
  }
)

function beginDrag(event: PointerEvent, tick: BeatTick) {
  if (event.button !== 0 || !event.isPrimary || props.busy || !currentGrid.value) return
  const target = event.currentTarget as HTMLElement
  target.setPointerCapture(event.pointerId)
  drag.value = {
    pointerId: event.pointerId,
    startClientX: event.clientX,
    tick,
    mode: resolveDragMode(event),
    moved: false,
    deltaSourceSec: 0,
    targetLocalSec: tick.sec,
    percentText: ''
  }
}

function moveDrag(event: PointerEvent) {
  const state = drag.value
  const snap = snapshot.value
  const grid = currentGrid.value
  if (!state || state.pointerId !== event.pointerId || !snap || !grid || !stageRef.value) return
  const dx = event.clientX - state.startClientX
  if (!state.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return
  const width = stageRef.value.getBoundingClientRect().width
  if (width <= 0) return

  const mode = resolveDragMode(event)
  const rawLocalSec = Math.max(
    0,
    Math.min(snap.durationSec, state.tick.sec + (dx / width) * snap.durationSec)
  )
  const mappedSourceSec = snap.timeMap.mapLocalToSource(rawLocalSec)
  let deltaSourceSec = mappedSourceSec - state.tick.sourceSec
  let percentText = ''
  let targetLocalSec = rawLocalSec

  if (mode === 'single') {
    const bounds = resolveSingleBeatDragBounds(grid, state.tick.sourceSec, props.sourceDurationSec)
    if (bounds) {
      deltaSourceSec = Math.max(bounds.minDeltaSec, Math.min(bounds.maxDeltaSec, deltaSourceSec))
      const refSpan =
        deltaSourceSec >= 0
          ? (bounds.nextBeatSpanSec ?? bounds.prevBeatSpanSec)
          : (bounds.prevBeatSpanSec ?? bounds.nextBeatSpanSec)
      if (refSpan && refSpan > 0) {
        const pct = Math.round((deltaSourceSec / refSpan) * 100)
        percentText = `${pct >= 0 ? '+' : ''}${pct}%`
      }
      targetLocalSec = snap.timeMap.mapSourceToLocal(state.tick.sourceSec + deltaSourceSec)
    }
  }

  drag.value = {
    ...state,
    mode,
    moved: true,
    deltaSourceSec,
    targetLocalSec,
    percentText
  }
}

async function finishDrag(event: PointerEvent) {
  const state = drag.value
  if (!state || state.pointerId !== event.pointerId) return
  drag.value = undefined
  const grid = currentGrid.value
  if (!grid) return

  if (!state.moved) {
    popover.value = {
      sourceSec: state.tick.sourceSec,
      localSec: state.tick.sec,
      clientX: event.clientX,
      clientY: event.clientY
    }
    syncBpmInput()
    requestAnimationFrame(() => popoverRef.value?.focus({ preventScroll: true }))
    return
  }

  if (Math.abs(state.deltaSourceSec) < 0.0005) return
  const next =
    state.mode === 'whole'
      ? shiftWholeStudioGrid(grid, state.deltaSourceSec, props.sourceDurationSec)
      : state.mode === 'fromHere'
        ? shiftStudioGridFromBeat(
            grid,
            state.tick.sourceSec,
            state.deltaSourceSec,
            props.sourceDurationSec
          )
        : adjustStudioGridSingleBeat(
            grid,
            state.tick.sourceSec,
            state.deltaSourceSec,
            props.sourceDurationSec
          )
  if (next) {
    await props.onChangeGrid(props.item.track, next, 'edit')
  }
}

function cancelDrag() {
  drag.value = undefined
}

function openTickPopover(tick: BeatTick, anchor: HTMLElement | null) {
  if (props.busy || !currentGrid.value) return
  const rect = anchor?.getBoundingClientRect()
  popover.value = {
    sourceSec: tick.sourceSec,
    localSec: tick.sec,
    clientX: rect ? rect.left + rect.width / 2 : 0,
    clientY: rect ? rect.top : 0
  }
  syncBpmInput()
  requestAnimationFrame(() => popoverRef.value?.focus({ preventScroll: true }))
}

function handleTickKeydown(event: KeyboardEvent, tick: BeatTick) {
  if (props.busy || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    openTickPopover(tick, event.currentTarget as HTMLElement | null)
    return
  }
  const ticks = stageRef.value?.querySelectorAll<HTMLButtonElement>('.inline-beatgrid-tick')
  if (!ticks?.length) return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'Home' ||
    event.key === 'End'
  ) {
    const idx = visibleTicks.value.findIndex((item) => item.key === tick.key)
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? ticks.length - 1
          : idx + (event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    const target = ticks[nextIdx]
    if (target) {
      event.preventDefault()
      target.focus({ preventScroll: true })
    }
  }
}

async function handleTickWheel(event: WheelEvent) {
  const grid = currentGrid.value
  if (props.busy || drag.value || !grid || !event.deltaY) return
  const ms = (event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 2 : 10)
  const next = shiftWholeStudioGrid(grid, ms / 1000, props.sourceDurationSec)
  if (next) await props.onChangeGrid(props.item.track, next, 'edit')
}

async function handleSetDownbeat() {
  const grid = currentGrid.value
  const state = popover.value
  if (!grid || !state || props.busy) return
  const next = setStudioGridDownbeatAtSourceSec(grid, state.sourceSec, props.sourceDurationSec)
  if (next) await props.onChangeGrid(props.item.track, next, 'edit')
}

async function handleNudgeWhole(ms: number) {
  const grid = currentGrid.value
  const state = popover.value
  if (!grid || !state || props.busy) return
  const deltaSec = ms / 1000
  const next = shiftWholeStudioGrid(grid, deltaSec, props.sourceDurationSec)
  if (next && (await props.onChangeGrid(props.item.track, next, 'edit'))) {
    popover.value = { ...state, sourceSec: Math.max(0, state.sourceSec + deltaSec) }
  }
}

async function handleNudgeFromHere(ms: number) {
  const grid = currentGrid.value
  const state = popover.value
  if (!grid || !state || props.busy) return
  const deltaSec = ms / 1000
  const next = shiftStudioGridFromBeat(grid, state.sourceSec, deltaSec, props.sourceDurationSec)
  if (next && (await props.onChangeGrid(props.item.track, next, 'edit'))) {
    popover.value = { ...state, sourceSec: Math.max(0, state.sourceSec + deltaSec) }
  }
}

function handleBpmInputKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    event.preventDefault()
    void handleApplyBpm()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    const current = Number(bpmInput.value)
    const fallback = popoverBeatInfo.value?.bpm ?? 120
    const base = Number.isFinite(current) && current > 0 ? current : fallback
    const step = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 0.1 : 1)
    const next = Math.min(300, Math.max(20, Number((base + step).toFixed(2))))
    bpmInput.value = String(next)
  }
}

async function handleApplyBpm(targetBpm?: number) {
  const grid = currentGrid.value
  const state = popover.value
  if (!grid || !state || props.busy) return
  const numeric = targetBpm ?? Number(bpmInput.value)
  if (!Number.isFinite(numeric) || numeric <= 0) return
  const next = setStudioGridFixedBpm(grid, numeric, state.sourceSec, props.sourceDurationSec)
  if (next) await props.onChangeGrid(props.item.track, next, 'edit')
}

async function handleResetGrid() {
  if (!props.originalGrid || props.busy) return
  if (await props.onChangeGrid(props.item.track, props.originalGrid, 'reset')) {
    closePopover()
  }
}

function handleOpenFull() {
  closePopover()
  props.onOpenFullEditor(props.item.track.id)
}

function handlePopoverKeydown(event: KeyboardEvent) {
  if (props.busy || !popover.value || !popoverBeatInfo.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input,textarea,select,[contenteditable=true]')) return
  if (event.ctrlKey || event.metaKey) return
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    void handleNudgeFromHere(event.key === 'ArrowLeft' ? -15 : 15)
    return
  }
  if (event.altKey) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    const step = event.shiftKey ? 2 : 10
    void handleNudgeWhole(event.key === 'ArrowLeft' ? -step : step)
    return
  }
  if (!event.repeat && event.code === 'KeyD' && popoverBeatInfo.value.beatInBar !== 1) {
    event.preventDefault()
    void handleSetDownbeat()
    return
  }
  if (
    !event.repeat &&
    (event.code === 'BracketLeft' || event.key === '[') &&
    popoverBeatInfo.value.bpm / 2 >= 20
  ) {
    event.preventDefault()
    void handleApplyBpm(popoverBeatInfo.value.bpm / 2)
    return
  }
  if (
    !event.repeat &&
    (event.code === 'BracketRight' || event.key === ']') &&
    popoverBeatInfo.value.bpm * 2 <= 300
  ) {
    event.preventDefault()
    void handleApplyBpm(popoverBeatInfo.value.bpm * 2)
    return
  }
  if (!event.repeat && event.code === 'KeyR' && canReset.value) {
    event.preventDefault()
    void handleResetGrid()
    return
  }
  if (!event.repeat && event.code === 'KeyE') {
    event.preventDefault()
    handleOpenFull()
  }
}

function onGlobalPointerDown(event: PointerEvent) {
  if (!popover.value) return
  const el = popoverRef.value
  if (el && event.target instanceof Node && el.contains(event.target)) return
  closePopover()
}

function onGlobalKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (drag.value) {
    event.preventDefault()
    event.stopPropagation()
    drag.value = undefined
    return
  }
  if (popover.value) {
    event.preventDefault()
    event.stopPropagation()
    closePopover()
  }
}

watch(
  () => !!popover.value || !!drag.value,
  (active) => {
    if (active) {
      window.addEventListener('pointerdown', onGlobalPointerDown, true)
      window.addEventListener('keydown', onGlobalKeyDown, true)
    } else {
      window.removeEventListener('pointerdown', onGlobalPointerDown, true)
      window.removeEventListener('keydown', onGlobalKeyDown, true)
    }
  }
)

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
  window.removeEventListener('keydown', onGlobalKeyDown, true)
})
</script>

<template>
  <div v-if="inViewport && visibleTicks.length" ref="stageRef" class="inline-beatgrid-overlay">
    <i
      v-if="activeHoverTick"
      class="inline-beatgrid-guide"
      :class="{ 'is-downbeat': activeHoverTick.level === 'downbeat', 'is-dragging': !!drag?.moved }"
      :style="{ left: `${activeHoverTick.leftPct}%` }"
    />
    <i
      v-if="dragTargetPct !== null"
      class="inline-beatgrid-ghost"
      :style="{ left: `${dragTargetPct}%` }"
    />
    <output
      v-if="dragTargetPct !== null && dragBadgeText"
      class="inline-beatgrid-readout"
      :style="{ left: `${dragTargetPct}%` }"
    >
      {{ dragBadgeText }}
    </output>

    <div class="inline-beatgrid-rail">
      <BubbleBoxTrigger
        v-for="tick in visibleTicks"
        :key="tick.key"
        tag="button"
        type="button"
        wrapper-tag="span"
        class="inline-beatgrid-tick"
        :class="{
          'is-downbeat': tick.level === 'downbeat',
          'is-active': activeHoverTick?.key === tick.key
        }"
        :wrapper-style="`left: ${tick.leftPct}%`"
        :title="t('mixtape.studio.inlineGridTickHint')"
        :aria-label="t('mixtape.studio.inlineGridTickHint')"
        :show-delay="360"
        :hide-delay="40"
        :disabled="busy"
        :data-inline-beat-sec="tick.sourceSec.toFixed(4)"
        :data-inline-beat-level="tick.level"
        @mouseenter="hoveredKey = tick.key"
        @mouseleave="hoveredKey === tick.key && (hoveredKey = '')"
        @pointerdown.prevent.stop="beginDrag($event, tick)"
        @pointermove.stop="moveDrag"
        @pointerup.stop="finishDrag"
        @pointercancel.stop="cancelDrag"
        @lostpointercapture="cancelDrag"
        @wheel.prevent.stop="handleTickWheel"
        @keydown.stop="handleTickKeydown($event, tick)"
        @mousedown.stop
        @click.stop
        @dblclick.stop
      >
        <i class="inline-beatgrid-tick__notch" />
      </BubbleBoxTrigger>
    </div>

    <Teleport to="body">
      <section
        v-if="popover && popoverBeatInfo"
        ref="popoverRef"
        tabindex="-1"
        role="dialog"
        class="inline-beatgrid-popover"
        :style="popoverStyle"
        :aria-label="t('mixtape.studio.inlineGridTitle')"
        @pointerdown.stop
        @mousedown.stop
        @click.stop
        @keydown.stop="handlePopoverKeydown"
      >
        <header class="inline-beatgrid-popover__head">
          <div class="inline-beatgrid-popover__title">
            <strong>
              {{
                t('mixtape.studio.inlineGridBeatPos', {
                  bar: popoverBeatInfo.barNumber,
                  beat: popoverBeatInfo.beatInBar
                })
              }}
            </strong>
            <span class="inline-beatgrid-popover__bpm">
              {{ popoverBeatInfo.bpm.toFixed(2) }} BPM
              <em v-if="canReset" class="inline-beatgrid-popover__edited">*</em>
            </span>
          </div>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="inline-beatgrid-popover__close"
            :title="t('common.close')"
            shortcut="Esc"
            :aria-label="t('common.close')"
            @click="closePopover"
          >
            ×
          </BubbleBoxTrigger>
        </header>

        <div class="inline-beatgrid-popover__row">
          <button
            type="button"
            class="inline-beatgrid-popover__btn is-primary"
            data-inline-grid-downbeat
            :disabled="busy || popoverBeatInfo.beatInBar === 1"
            @click="handleSetDownbeat"
          >
            {{
              popoverBeatInfo.beatInBar === 1
                ? t('mixtape.studio.inlineGridAlreadyDownbeat')
                : `${t('mixtape.studio.inlineGridSetDownbeat')} (D)`
            }}
          </button>
        </div>

        <div class="inline-beatgrid-popover__group">
          <span class="inline-beatgrid-popover__label">
            {{ t('mixtape.studio.inlineGridShiftWhole') }}
          </span>
          <div class="inline-beatgrid-popover__btns">
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              data-inline-grid-nudge="-10"
              :disabled="busy"
              @click="handleNudgeWhole(-10)"
            >
              -10ms
            </button>
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              data-inline-grid-nudge="-2"
              :disabled="busy"
              @click="handleNudgeWhole(-2)"
            >
              -2ms
            </button>
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              data-inline-grid-nudge="2"
              :disabled="busy"
              @click="handleNudgeWhole(2)"
            >
              +2ms
            </button>
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              data-inline-grid-nudge="10"
              :disabled="busy"
              @click="handleNudgeWhole(10)"
            >
              +10ms
            </button>
          </div>
        </div>

        <div class="inline-beatgrid-popover__group">
          <span class="inline-beatgrid-popover__label">
            {{ t('mixtape.studio.inlineGridShiftFromHere') }}
          </span>
          <div class="inline-beatgrid-popover__btns">
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              data-inline-grid-from-here="-15"
              :disabled="busy"
              @click="handleNudgeFromHere(-15)"
            >
              -15ms
            </button>
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              data-inline-grid-from-here="15"
              :disabled="busy"
              @click="handleNudgeFromHere(15)"
            >
              +15ms
            </button>
          </div>
        </div>

        <div class="inline-beatgrid-popover__group">
          <span class="inline-beatgrid-popover__label">
            {{ t('mixtape.studio.inlineGridSetBpm') }}
          </span>
          <div class="inline-beatgrid-popover__bpm-row">
            <input
              v-model="bpmInput"
              type="number"
              step="0.01"
              min="20"
              max="300"
              class="inline-beatgrid-popover__input"
              data-inline-grid-bpm-input
              :disabled="busy"
              @wheel.prevent="handleBpmWheel"
              @keydown.stop="handleBpmInputKeydown"
            />
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              data-inline-grid-bpm-apply
              :disabled="busy"
              @click="handleApplyBpm()"
            >
              {{ t('mixtape.studio.inlineGridApply') }}
            </button>
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              :disabled="busy || popoverBeatInfo.bpm / 2 < 20"
              @click="handleApplyBpm(popoverBeatInfo.bpm / 2)"
            >
              ½×
            </button>
            <button
              type="button"
              class="inline-beatgrid-popover__btn"
              :disabled="busy || popoverBeatInfo.bpm * 2 > 300"
              @click="handleApplyBpm(popoverBeatInfo.bpm * 2)"
            >
              2×
            </button>
          </div>
        </div>

        <p class="inline-beatgrid-popover__hint">
          {{ t('mixtape.studio.inlineGridDragHint') }}
        </p>

        <footer class="inline-beatgrid-popover__foot">
          <button
            type="button"
            class="inline-beatgrid-popover__btn"
            data-inline-grid-reset
            :disabled="busy || !canReset"
            @click="handleResetGrid"
          >
            {{ t('mixtape.studio.gridReset') }}
          </button>
          <button
            type="button"
            class="inline-beatgrid-popover__btn"
            data-inline-grid-full
            :disabled="busy"
            @click="handleOpenFull"
          >
            {{ t('mixtape.studio.inlineGridOpenFull') }}
          </button>
        </footer>
      </section>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.inline-beatgrid-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 10;
}

.inline-beatgrid-guide {
  position: absolute;
  top: 19px;
  bottom: 0;
  width: 1.5px;
  transform: translateX(-50%);
  background: var(--accent);
  opacity: 0.85;
  pointer-events: none;
}

.inline-beatgrid-guide.is-downbeat {
  background: var(--studio-amber);
}

.inline-beatgrid-guide.is-dragging {
  opacity: 0.4;
  border-left: 1px dashed var(--text-weak);
  background: transparent;
}

.inline-beatgrid-ghost {
  position: absolute;
  top: 19px;
  bottom: 0;
  width: 2px;
  transform: translateX(-50%);
  background: var(--studio-amber);
  box-shadow: 0 0 6px color-mix(in srgb, var(--studio-amber) 60%, transparent);
  pointer-events: none;
}

.inline-beatgrid-readout {
  position: absolute;
  bottom: 20px;
  transform: translateX(-50%);
  padding: 2px 6px;
  border-radius: 3px;
  border: 1px solid var(--studio-amber);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 2px 8px var(--mixtape-menu-shadow);
}

.inline-beatgrid-rail {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 16px;
  pointer-events: none;
}

.inline-beatgrid-rail :deep(> span) {
  position: absolute;
  bottom: 0;
  transform: translateX(-50%);
  pointer-events: auto;
}

.inline-beatgrid-tick {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 12px;
  height: 16px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: ew-resize;
  touch-action: none;
  outline: none;
}

.inline-beatgrid-tick__notch {
  display: block;
  width: 2px;
  height: 5px;
  border-radius: 1px 1px 0 0;
  background: var(--text-weak);
  opacity: 0.52;
  transition:
    height 0.1s ease,
    opacity 0.1s ease,
    background-color 0.1s ease;
}

.inline-beatgrid-tick.is-downbeat .inline-beatgrid-tick__notch {
  width: 3px;
  height: 8px;
  background: var(--studio-amber);
  opacity: 0.78;
}

.inline-beatgrid-tick:hover .inline-beatgrid-tick__notch,
.inline-beatgrid-tick:focus-visible .inline-beatgrid-tick__notch,
.inline-beatgrid-tick.is-active .inline-beatgrid-tick__notch {
  height: 12px;
  opacity: 1;
  background: var(--accent);
}

.inline-beatgrid-tick.is-downbeat:hover .inline-beatgrid-tick__notch,
.inline-beatgrid-tick.is-downbeat.is-active .inline-beatgrid-tick__notch {
  background: var(--studio-amber);
}
</style>

<style lang="scss">
.inline-beatgrid-popover {
  position: fixed;
  z-index: 4200;
  outline: none;
  box-sizing: border-box;
  padding: 10px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 6px 20px var(--mixtape-menu-shadow);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.inline-beatgrid-popover__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.inline-beatgrid-popover__title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.inline-beatgrid-popover__bpm {
  font-size: 11px;
  color: var(--text-weak);
}

.inline-beatgrid-popover__edited {
  font-style: normal;
  color: var(--studio-amber);
  font-weight: 700;
}

.inline-beatgrid-popover__close {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-weak);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.inline-beatgrid-popover__close:hover {
  background: var(--hover);
  color: var(--text);
}

.inline-beatgrid-popover__group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.inline-beatgrid-popover__label {
  font-size: 11px;
  color: var(--text-weak);
}

.inline-beatgrid-popover__row,
.inline-beatgrid-popover__btns,
.inline-beatgrid-popover__bpm-row,
.inline-beatgrid-popover__foot {
  display: flex;
  align-items: center;
  gap: 4px;
}

.inline-beatgrid-popover__btns .inline-beatgrid-popover__btn,
.inline-beatgrid-popover__row .inline-beatgrid-popover__btn,
.inline-beatgrid-popover__foot .inline-beatgrid-popover__btn {
  flex: 1;
}

.inline-beatgrid-popover__btn {
  height: 24px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}

.inline-beatgrid-popover__btn:enabled:hover {
  background: var(--hover);
}

.inline-beatgrid-popover__btn.is-primary:enabled {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg));
}

.inline-beatgrid-popover__btn:disabled {
  opacity: 0.48;
  cursor: default;
}

.inline-beatgrid-popover__input {
  width: 72px;
  height: 24px;
  padding: 0 6px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
}

.inline-beatgrid-popover__hint {
  margin: 0;
  font-size: 10px;
  line-height: 1.45;
  color: var(--text-weak);
}

.inline-beatgrid-popover__foot {
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
</style>
