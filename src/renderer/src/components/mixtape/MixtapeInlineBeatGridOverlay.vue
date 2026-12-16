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
import {
  computeInlineGridPopoverStyle,
  filterVisibleInlineBeatTicks,
  formatInlineGridDragBadge,
  type InlineBeatTick,
  type InlineGridDragMode
} from '../../composables/mixtape/inlineBeatGridOverlayState'
import { buildTrackRuntimeTempoSnapshot } from '../../composables/mixtape/trackRuntimeTempoSnapshot'
import type { MixtapeTrack, TimelineTrackLayout } from '../../composables/mixtape/types'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeInlineBeatGridPopover from './MixtapeInlineBeatGridPopover.vue'

type DragState = {
  pointerId: number
  startClientX: number
  tick: InlineBeatTick
  mode: InlineGridDragMode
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

const DRAG_THRESHOLD_PX = 4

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
const popoverRef = ref<InstanceType<typeof MixtapeInlineBeatGridPopover>>()
const hoveredKey = ref('')
const drag = shallowRef<DragState>()
const popover = ref<PopoverState | null>(null)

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

const visibleTicks = computed<InlineBeatTick[]>(() => {
  const snap = snapshot.value
  if (!snap || snap.durationSec <= 0 || props.item.width <= 0) return []
  return filterVisibleInlineBeatTicks({
    lines: snap.visibleGridLines,
    durationSec: snap.durationSec,
    itemWidth: props.item.width,
    itemStartX: props.item.startX,
    scrollLeft: props.scrollLeft,
    viewportWidth: props.viewportWidth
  })
})

const activeHoverTick = computed(() => {
  if (drag.value) return drag.value.tick
  if (hoveredKey.value) {
    return visibleTicks.value.find((tick) => tick.key === hoveredKey.value) ?? null
  }
  if (popover.value) {
    return (
      visibleTicks.value.reduce<InlineBeatTick | null>((best, tick) => {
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
  return computeInlineGridPopoverStyle({
    clientX: state.clientX,
    clientY: state.clientY,
    viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
    viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 720
  })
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
  return formatInlineGridDragBadge({
    mode: state.mode,
    deltaSourceSec: state.deltaSourceSec,
    percentText: state.percentText,
    labels: {
      whole: t('mixtape.studio.inlineGridModeWhole'),
      fromHere: t('mixtape.studio.inlineGridModeFromHere'),
      single: t('mixtape.studio.inlineGridModeSingle')
    }
  })
})

function resolveDragMode(event: PointerEvent): InlineGridDragMode {
  if (event.altKey) return 'whole'
  if (event.shiftKey) return 'fromHere'
  return 'single'
}

function closePopover() {
  popover.value = null
}

watch(
  () => [props.enabled, props.item.track.id, props.renderZoom < STUDIO_DRAW_BEATS_ZOOM],
  () => {
    drag.value = undefined
    closePopover()
  }
)

function beginDrag(event: PointerEvent, tick: InlineBeatTick) {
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
    requestAnimationFrame(() => popoverRef.value?.focusRoot())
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

function openTickPopover(tick: InlineBeatTick, anchor: HTMLElement | null) {
  if (props.busy || !currentGrid.value) return
  const rect = anchor?.getBoundingClientRect()
  popover.value = {
    sourceSec: tick.sourceSec,
    localSec: tick.sec,
    clientX: rect ? rect.left + rect.width / 2 : 0,
    clientY: rect ? rect.top : 0
  }
  requestAnimationFrame(() => popoverRef.value?.focusRoot())
}

function handleTickKeydown(event: KeyboardEvent, tick: InlineBeatTick) {
  if (props.busy || event.ctrlKey || event.metaKey || event.isComposing) return
  const grid = currentGrid.value
  if (event.altKey && grid && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    const deltaSec = (event.key === 'ArrowLeft' ? -15 : 15) / 1000
    const next = shiftStudioGridFromBeat(grid, tick.sourceSec, deltaSec, props.sourceDurationSec)
    if (next) void props.onChangeGrid(props.item.track, next, 'edit')
    return
  }
  if (event.altKey) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    openTickPopover(tick, event.currentTarget as HTMLElement | null)
    return
  }
  if (grid && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    const ms = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 2 : 10)
    const next = shiftWholeStudioGrid(grid, ms / 1000, props.sourceDurationSec)
    if (next) void props.onChangeGrid(props.item.track, next, 'edit')
    return
  }
  if (!event.repeat && grid && event.code === 'KeyD') {
    event.preventDefault()
    const next = setStudioGridDownbeatAtSourceSec(grid, tick.sourceSec, props.sourceDurationSec)
    if (next) void props.onChangeGrid(props.item.track, next, 'edit')
    return
  }
  if (!event.repeat && event.code === 'KeyR' && canReset.value) {
    event.preventDefault()
    void handleResetGrid()
    return
  }
  const ticks = stageRef.value?.querySelectorAll<HTMLButtonElement>('.inline-beatgrid-tick')
  if (!ticks?.length) return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown' ||
    event.key === 'Home' ||
    event.key === 'End'
  ) {
    const idx = visibleTicks.value.findIndex((item) => item.key === tick.key)
    const forward = event.code === 'BracketRight' || event.key === ']' || event.key === 'PageUp'
    const stride = event.key === 'PageUp' || event.key === 'PageDown' ? 4 : 1
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? ticks.length - 1
          : Math.max(0, Math.min(ticks.length - 1, idx + (forward ? stride : -stride)))
    const target = ticks[nextIdx]
    if (target && nextIdx !== idx) {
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

async function handleApplyBpm(numeric: number) {
  const grid = currentGrid.value
  const state = popover.value
  if (!grid || !state || props.busy || !Number.isFinite(numeric) || numeric <= 0) return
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

function handleStepPopoverBeat(direction: -1 | 1) {
  const list = visibleTicks.value
  const state = popover.value
  if (!state || list.length <= 1) return
  const curIdx = list.reduce(
    (best, item, idx) =>
      Math.abs(item.sourceSec - state.sourceSec) < Math.abs(list[best]!.sourceSec - state.sourceSec)
        ? idx
        : best,
    0
  )
  const nextTick = list[curIdx + direction]
  if (nextTick) {
    popover.value = { ...state, sourceSec: nextTick.sourceSec, localSec: nextTick.sec }
  }
}

function onGlobalPointerDown(event: PointerEvent) {
  if (!popover.value) return
  if (event.target instanceof Node && popoverRef.value?.containsNode(event.target)) return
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

    <MixtapeInlineBeatGridPopover
      v-if="popover && popoverBeatInfo"
      ref="popoverRef"
      :beat-info="popoverBeatInfo"
      :popover-style="popoverStyle"
      :busy="busy"
      :can-reset="canReset"
      @close="closePopover"
      @set-downbeat="handleSetDownbeat"
      @nudge-whole="handleNudgeWhole"
      @nudge-from-here="handleNudgeFromHere"
      @apply-bpm="handleApplyBpm"
      @reset-grid="handleResetGrid"
      @open-full="handleOpenFull"
      @step-beat="handleStepPopoverBeat"
    />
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
