<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type CSSProperties
} from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useI18n } from '@renderer/composables/useI18n'
import {
  BASE_PX_PER_SEC,
  GRID_BEAT_LINE_WIDTH,
  MIXTAPE_WIDTH_SCALE,
  resolveTimelineGridBarWidth,
  TIMELINE_SIDE_PADDING_PX
} from '@renderer/composables/mixtape/constants'
import { resolveRoundedTimelineAbsolutePx } from '@renderer/composables/mixtape/timelinePixelMath'
import {
  normalizeMixtapeGlobalBpmEnvelopePoints,
  resolveDefaultGlobalBpmFromTracks,
  sampleMixtapeGlobalBpmAtSec
} from '@renderer/composables/mixtape/mixtapeGlobalTempoModel'
import { createMixtapeMasterGrid } from '@renderer/composables/mixtape/mixtapeMasterGrid'
import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec,
  mixtapeStudioTempoPreset
} from '@renderer/composables/mixtape/mixtapeGlobalTempoState'
import { mapTrackBpmToYPercent } from '@renderer/composables/mixtape/trackTempoVisual'
import {
  formatTrackBpmDisplay,
  roundTrackTempoSec
} from '@renderer/composables/mixtape/trackTempoModel'
import {
  tempoEditDuration,
  insertTempoPoint,
  liftTempoSegment,
  moveTempoPoint,
  type TempoScale
} from '../../composables/mixtape/studioTempoEdit'
import type { StudioTempoLane } from '../../composables/mixtape/useStudioTempoLane'
import { clonePoints, resolveLockedPointSec } from './mixtapeGlobalBpmEditorShared'
import type { MixtapeBpmPoint, MixtapeTrack } from '@renderer/composables/mixtape/types'
import { resizeCanvasWithScaleMetrics } from '@renderer/utils/canvasScale'

const props = defineProps<{
  visible: boolean
  expanded: boolean
  isLightTheme: boolean
  playlistId: string
  tracks: MixtapeTrack[]
  heightPx: number
  renderZoomLevel: number
  timelineScrollLeft: number
  timelineViewportWidth: number
  playheadSec?: number
  playheadSecBridge?: { ref: { value: number } }
  playheadVisible: boolean
  timelineContentWidth: number
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
  lane: StudioTempoLane
  ramp?: { start: number; end: number; at: number; move: (fraction: number) => Promise<void> }
}>()
const emit = defineEmits<{ expand: [] }>()

type DragState = {
  pointIndex: number
  segment: boolean
  points: MixtapeBpmPoint[]
  origin: ReturnType<StudioTempoLane['capture']>
  x: number
  y: number
  insertSec: number
  scale: TempoScale
  ramp?: typeof props.ramp
  moved: boolean
  current?: MixtapeBpmPoint[]
}

type PointDot = {
  index: number
  xPx: number
  y: number
  yPx: number
  bpm: number
  labelPlacement: 'above' | 'below'
  isBoundary: boolean
  isActive: boolean
  isAuto: boolean
  edge: 'start' | 'end' | null
}

type CollapsedPointChip = {
  width: number
  key: string
  xPx: number
  label: string
}

type ProjectedTrackGridLine = {
  key: string
  sec: number
  leftPx: number
  level: 'downbeat' | 'beat'
}

const dragState = shallowRef<DragState | null>(null)
const focusedPointIndex = ref<number | null>(null)
const ghostPointState = ref<{ sec: number; bpm: number } | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const gridCanvasRef = ref<HTMLCanvasElement | null>(null)
let dragListeners: AbortController | null = null
let previewTrackSyncRaf = 0
let gridCanvasRaf = 0
const { t } = useI18n()

const clampNumber = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

const durationForTracks = (tracks: MixtapeTrack[]) =>
  Math.max(
    0,
    ...tracks.map((track) => {
      const startSec = Number(track.startSec)
      const durationSec = Math.max(0, Number(props.resolveTrackDurationSeconds(track)) || 0)
      const safeStartSec = Number.isFinite(startSec) && startSec >= 0 ? startSec : 0
      return safeStartSec + durationSec
    })
  )

const timelineDurationSec = computed(() => durationForTracks(props.tracks))

const shouldShowLane = computed(() => props.visible && timelineDurationSec.value > 0)
const shouldRenderEditor = computed(() => shouldShowLane.value && props.expanded)
const defaultBpm = computed(() =>
  Math.max(
    resolveDefaultGlobalBpmFromTracks(props.tracks),
    mixtapeStudioTempoPreset.value ? 100 : 0
  )
)
const pxPerSec = computed(
  () => BASE_PX_PER_SEC * MIXTAPE_WIDTH_SCALE * Math.max(0.1, Number(props.renderZoomLevel) || 0.1)
)

const resolveTimelineXPx = (sec: number) =>
  clampNumber(
    resolveRoundedTimelineAbsolutePx(sec, pxPerSec.value),
    TIMELINE_SIDE_PADDING_PX,
    Math.max(
      TIMELINE_SIDE_PADDING_PX,
      Number(props.timelineContentWidth) - TIMELINE_SIDE_PADDING_PX
    )
  )

const resolveTimelineSecByLocalXPx = (xPx: number) => {
  return clampNumber(
    Math.max(0, Number(xPx) - TIMELINE_SIDE_PADDING_PX) / Math.max(0.0001, pxPerSec.value),
    0,
    Math.max(0, timelineDurationSec.value)
  )
}

const resolveRoundedTimelineSec = (sec: number) =>
  roundTrackTempoSec(clampNumber(Number(sec) || 0, 0, Math.max(0, timelineDurationSec.value)))

const plotHeightPx = computed(() => Math.max(1, Math.max(0, Number(props.heightPx) || 0) - 2))

const resolvePlotYPx = (yPercent: number) =>
  Number(((clampNumber(Number(yPercent) || 0, 0, 100) / 100) * plotHeightPx.value).toFixed(3))

const rampDraft = ref<number>()
const effectivePoints = computed<MixtapeBpmPoint[]>(() => {
  const points = normalizeMixtapeGlobalBpmEnvelopePoints(
    mixtapeGlobalTempoEnvelope.value,
    tempoEditDuration(mixtapeGlobalTempoEnvelope.value, timelineDurationSec.value),
    defaultBpm.value
  )
  const i = dragState.value?.pointIndex
  if (rampDraft.value !== undefined && i !== undefined && points[i]) points[i].sec = rampDraft.value
  return points
})
const pivotIndex = computed(() => {
  const ramp = props.ramp
  if (!ramp || props.lane.mode.value !== 'glide') return -1
  if (dragState.value?.ramp) return dragState.value.pointIndex
  return effectivePoints.value.findIndex((p) => Math.abs(p.sec - ramp.at) < 0.0001)
})

const visualRange = computed(() => {
  const scale = dragState.value?.scale ?? props.lane.scale.value
  return { ...scale, baseBpm: (scale.minBpm + scale.maxBpm) / 2 }
})

const bpmPolyline = computed(() => {
  if (!effectivePoints.value.length || props.timelineContentWidth <= 0) return ''
  return effectivePoints.value
    .map((point) => {
      const x = resolveTimelineXPx(Number(point.sec)).toFixed(3)
      const yPercent = mapTrackBpmToYPercent(
        Number(point.bpm),
        visualRange.value.baseBpm,
        visualRange.value.minBpm,
        visualRange.value.maxBpm
      )
      const y = resolvePlotYPx(yPercent).toFixed(3)
      return `${x},${y}`
    })
    .join(' ')
})

const bpmPolygon = computed(() => {
  const line = bpmPolyline.value
  if (!line) return ''
  const height = Math.max(1, plotHeightPx.value)
  const first = resolveTimelineXPx(effectivePoints.value[0].sec)
  const last = resolveTimelineXPx(effectivePoints.value.at(-1)!.sec)
  return `${first},${height} ${line} ${last},${height}`
})

const pointDots = computed<PointDot[]>(() => {
  const dragIndex = dragState.value?.pointIndex
  return effectivePoints.value.map((point, index) => {
    const xPx = resolveTimelineXPx(Number(point.sec))
    const y = mapTrackBpmToYPercent(
      Number(point.bpm),
      visualRange.value.baseBpm,
      visualRange.value.minBpm,
      visualRange.value.maxBpm
    )
    const yPx = resolvePlotYPx(y)
    const isBoundary = index === 0 || index === effectivePoints.value.length - 1
    const isActive =
      dragIndex === index ||
      focusedPointIndex.value === index ||
      (!!dragState.value?.segment && dragState.value.pointIndex + 1 === index)
    return {
      index,
      xPx,
      y,
      yPx,
      bpm: Number(point.bpm),
      labelPlacement: yPx <= 34 ? 'below' : 'above',
      isBoundary,
      isActive,
      isAuto: point.source === 'auto',
      edge: !isBoundary ? null : index === 0 ? 'start' : 'end'
    }
  })
})

const estimateCollapsedChipWidth = (label: string) => Math.max(58, 18 + label.length * 6)

const buildCollapsedChipLabel = (labels: Set<string>) => {
  const [first, second] = labels.values()
  if (labels.size === 1) return `BPM ${first}`
  return labels.size === 2 ? `BPM ${first}/${second}` : `BPM ${first}+${labels.size - 1}`
}

const collapsedPointChips = computed<CollapsedPointChip[]>(() => {
  const transitionPoints = effectivePoints.value.filter((point, index, points) => {
    const label = formatBpmLabel(point.bpm)
    const previousLabel = index > 0 ? formatBpmLabel(points[index - 1]?.bpm) : label
    const nextLabel = index + 1 < points.length ? formatBpmLabel(points[index + 1]?.bpm) : label
    return label !== previousLabel || label !== nextLabel
  })
  const displayPoints = transitionPoints.length
    ? transitionPoints
    : effectivePoints.value.slice(0, 1)
  const laneWidth = Math.max(0, props.timelineContentWidth)
  const chips: (CollapsedPointChip & { labels: Set<string> })[] = []
  for (const [index, point] of displayPoints.entries()) {
    const labels = new Set([formatBpmLabel(point.bpm)])
    let chip = {
      labels,
      label: buildCollapsedChipLabel(labels),
      key: `collapsed-bpm-${index}`,
      width: 0,
      xPx: resolveTimelineXPx(point.sec)
    }
    while (true) {
      chip.width = Math.min(laneWidth, estimateCollapsedChipWidth(chip.label))
      chip.xPx = Math.min(chip.xPx, laneWidth - chip.width)
      const previous = chips.at(-1)
      if (!previous || previous.xPx + previous.width + 10 < chip.xPx) break

      chips.pop()
      for (const label of chip.labels) previous.labels.add(label)
      previous.label = buildCollapsedChipLabel(previous.labels)
      chip = previous
    }
    chips.push(chip)
  }
  return chips
})

const ghostPointDot = computed(() => {
  const state = ghostPointState.value
  if (!state) return null
  const xPx = resolveTimelineXPx(state.sec)
  const y = mapTrackBpmToYPercent(
    state.bpm,
    visualRange.value.baseBpm,
    visualRange.value.minBpm,
    visualRange.value.maxBpm
  )
  const yPx = resolvePlotYPx(y)
  return {
    xPx,
    yPx,
    bpm: state.bpm,
    labelPlacement: yPx <= 28 ? 'below' : 'above'
  }
})

const visibleGridLines = computed<ProjectedTrackGridLine[]>(() => {
  const viewportStartSec = resolveTimelineSecByLocalXPx(Number(props.timelineScrollLeft) || 0)
  const viewportEndSec = resolveTimelineSecByLocalXPx(
    Math.max(0, Number(props.timelineScrollLeft) || 0) +
      Math.max(0, Number(props.timelineViewportWidth) || 0)
  )
  const masterGrid = createMixtapeMasterGrid({
    points: effectivePoints.value,
    phaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value,
    fallbackBpm: defaultBpm.value
  })
  const beatBufferSec = (32 * 60) / Math.max(1, defaultBpm.value)
  const minSec = Math.max(0, viewportStartSec - beatBufferSec)
  const maxSec = Math.min(timelineDurationSec.value, viewportEndSec + beatBufferSec)
  return masterGrid
    .buildVisibleGridLines(Number(props.renderZoomLevel) || 0, {
      minSec,
      maxSec
    })
    .map((line) => {
      const safeSec = resolveRoundedTimelineSec(line.sec)
      return {
        key: `master:${line.level}:${Math.round(safeSec * 1000)}`,
        sec: safeSec,
        leftPx: resolveTimelineXPx(safeSec),
        level: line.level
      }
    })
})

const resolveSnappedTimelineSec = (sec: number) => {
  const safeSec = resolveRoundedTimelineSec(sec)
  const lines = visibleGridLines.value
  if (!lines.length || safeSec === 0 || safeSec === roundTrackTempoSec(timelineDurationSec.value))
    return safeSec

  let low = 0
  let high = lines.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (lines[mid].sec < safeSec) low = mid + 1
    else high = mid
  }
  const left = lines[Math.max(0, low - 1)].sec
  const right = lines[Math.min(low, lines.length - 1)].sec
  return safeSec - left <= right - safeSec ? left : right
}

const currentPlayheadSec = computed(() =>
  clampNumber(
    Number(props.playheadSecBridge ? props.playheadSecBridge.ref.value : props.playheadSec) || 0,
    0,
    Math.max(0, timelineDurationSec.value)
  )
)

const currentBpmValue = computed(() =>
  sampleMixtapeGlobalBpmAtSec(effectivePoints.value, currentPlayheadSec.value, defaultBpm.value)
)

const formatBpmLabel = (value: number) => formatTrackBpmDisplay(value, '--')
const resolvePointTooltip = (point: PointDot) =>
  point.index === pivotIndex.value
    ? t('mixtape.studio.tempoPivot')
    : t(
        'mixtape.studio.' +
          (props.lane.mode.value === 'fixed'
            ? 'tempoFixedHint'
            : manual.value && !point.isBoundary
              ? 'tempoPointHint'
              : 'tempoAnchorHint'),
        { bpm: formatBpmLabel(point.bpm) }
      )

const currentBpmLabel = computed(() => formatBpmLabel(currentBpmValue.value))
const currentBpmText = computed(() => `BPM ${currentBpmLabel.value}`)

const labelViewportStyle = (xPx: number): CSSProperties => {
  const left = props.timelineScrollLeft - xPx
  const right =
    Math.min(props.timelineContentWidth, props.timelineScrollLeft + props.timelineViewportWidth) -
    xPx
  return {
    '--label-left-limit': `${left}px`,
    '--label-right-limit': `${right}px`,
    visibility: left <= 0 && right >= 0 ? 'visible' : 'hidden'
  }
}

const playheadMarkerStyle = computed(() => {
  const xPx = resolveTimelineXPx(currentPlayheadSec.value)
  return { left: `${xPx}px`, ...labelViewportStyle(xPx) }
})

const laneStyle = computed(() => ({
  width: `${Math.max(0, Number(props.timelineContentWidth) || 0)}px`,
  height: `${Math.max(0, Number(props.heightPx) || 0)}px`
}))

const gridCanvasStyle = computed(() => ({
  left: `${Math.max(0, Number(props.timelineScrollLeft) || 0)}px`,
  width: `${Math.max(0, Number(props.timelineViewportWidth) || 0)}px`,
  height: `${Math.max(0, Number(props.heightPx) || 0)}px`
}))

const drawGridCanvas = () => {
  const canvas = gridCanvasRef.value
  if (!canvas || !shouldRenderEditor.value) return
  const width = Math.max(0, Math.floor(Number(props.timelineViewportWidth) || 0))
  const height = Math.max(0, Math.floor(Number(props.heightPx) || 0))
  if (!width || !height) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  resizeCanvasWithScaleMetrics(canvas, ctx, width, height, window.devicePixelRatio || 1)
  const scrollLeft = Math.max(0, Number(props.timelineScrollLeft) || 0)
  const style = getComputedStyle(canvas)
  const visuals = {
    downbeat: {
      width: resolveTimelineGridBarWidth(props.renderZoomLevel),
      color: style.getPropertyValue('--mixtape-grid-line-downbeat').trim()
    },
    beat: {
      width: GRID_BEAT_LINE_WIDTH,
      color: style.getPropertyValue('--mixtape-grid-line-beat').trim()
    }
  }
  for (const line of visibleGridLines.value) {
    const visual = visuals[line.level]
    const x = line.leftPx - scrollLeft - visual.width / 2
    if (x + visual.width < -2 || x > width + 2) continue
    ctx.fillStyle = visual.color
    ctx.fillRect(x, 0, visual.width, height)
  }
}

const scheduleGridCanvasDraw = () => {
  if (gridCanvasRaf) return
  gridCanvasRaf = requestAnimationFrame(() => {
    gridCanvasRaf = 0
    drawGridCanvas()
  })
}

const manual = computed(() => props.lane.mode.value === 'manual')
const resolvePointer = (event: MouseEvent) => {
  const rect = stageRef.value?.getBoundingClientRect()
  if (!rect?.width || !rect.height) return
  const sec = resolveTimelineSecByLocalXPx(event.clientX - rect.left)
  const snapped = event.altKey ? roundTrackTempoSec(sec) : resolveSnappedTimelineSec(sec)
  return { sec, snapped }
}
function hover(event: MouseEvent) {
  if (dragState.value || !manual.value || props.lane.disabled.value) return
  const position = resolvePointer(event)
  if (!position) return
  const sec = position.snapped
  ghostPointState.value = {
    sec,
    bpm: sampleMixtapeGlobalBpmAtSec(effectivePoints.value, sec, defaultBpm.value)
  }
}
function context(event: MouseEvent, index?: number) {
  const position = resolvePointer(event)
  if (!position || props.lane.disabled.value) return
  ghostPointState.value = null
  const points = clonePoints(effectivePoints.value)
  const { menu } = props.lane
  menu.value = {
    x: event.clientX,
    y: event.clientY,
    sec: index === undefined ? position.snapped : points[index].sec,
    index,
    points
  }
}
function begin(event: MouseEvent, index?: number) {
  if (event.button !== 0 || event.detail > 1 || props.lane.disabled.value || dragState.value) return
  if (props.lane.mode.value === 'fixed') {
    context(event, index)
    return
  }
  const position = resolvePointer(event)
  if (!position) return
  ghostPointState.value = null
  const points = clonePoints(effectivePoints.value)
  if (points.length < 2) return
  let left = points.length - 1
  while (left > 0 && points[left].sec > position.sec) left--
  const pointIndex = index ?? Math.min(points.length - 2, Math.max(0, left))
  dragState.value = {
    pointIndex,
    segment: index === undefined,
    ramp: index === pivotIndex.value ? props.ramp : undefined,
    points,
    origin: props.lane.capture(),
    x: event.clientX,
    y: event.clientY,
    insertSec: position.snapped,
    scale: { ...props.lane.scale.value },
    moved: false
  }
  dragListeners?.abort()
  dragListeners = new AbortController()
  const { signal } = dragListeners
  window.addEventListener('mousemove', move, { signal, passive: false })
  window.addEventListener('mouseup', finish, { signal })
  window.addEventListener('blur', abort, { signal })
  window.addEventListener('keydown', escape, { signal, capture: true })
}
function move(event: MouseEvent) {
  const d = dragState.value
  if (!d) return
  if (!(event.buttons & 1)) {
    finish()
    return
  }
  event.preventDefault()
  const dx = event.clientX - d.x,
    dy = d.y - event.clientY
  if (!d.moved && Math.hypot(dx, dy) < 3) return
  d.moved = true
  const values = d.points
  const p = values[d.pointIndex]
  if (d.ramp) {
    const { start, end, at } = d.ramp
    const margin = (end - start) * 0.02
    rampDraft.value = clampNumber(at + dx / pxPerSec.value, start + margin, end - margin)
    return
  }
  const delta =
    Math.round(
      (dy * (d.scale.maxBpm - d.scale.minBpm) * 10) /
        (plotHeightPx.value * (event.shiftKey ? 10 : 1))
    ) / 10
  const maxBpm = Math.min(d.scale.maxBpm, Math.max(200, defaultBpm.value * 2))
  if (d.segment) {
    d.current = liftTempoSegment(values, d.pointIndex, delta, { minBpm: d.scale.minBpm, maxBpm })
  } else {
    const bpm = clampNumber(p.bpm + delta, Math.min(p.bpm, d.scale.minBpm), Math.max(p.bpm, maxBpm))
    const sec =
      Math.abs(dx) > 2
        ? roundTrackTempoSec(p.sec + dx / pxPerSec.value)
        : resolveLockedPointSec(values, d.pointIndex, bpm)
    d.current = moveTempoPoint(values, d.pointIndex, bpm, sec)
  }
  if (!previewTrackSyncRaf)
    previewTrackSyncRaf = requestAnimationFrame(() => {
      previewTrackSyncRaf = 0
      if (d.current && d === dragState.value) props.lane.preview(d.origin, d.current)
    })
}
function stop() {
  if (previewTrackSyncRaf) cancelAnimationFrame(previewTrackSyncRaf)
  previewTrackSyncRaf = 0
  dragListeners?.abort()
  dragListeners = null
  dragState.value = null
  rampDraft.value = undefined
  ghostPointState.value = null
}
function abort() {
  const d = dragState.value
  stop()
  if (d?.moved && !d.ramp) props.lane.cancel(d.origin)
}
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  abort()
}
function finish() {
  const d = dragState.value
  if (!d) return
  const pivot = rampDraft.value
  stop()
  if (d.ramp) {
    if (pivot !== undefined && Math.abs(pivot - d.ramp.at) > 0.001)
      void d.ramp.move((pivot - d.ramp.start) / (d.ramp.end - d.ramp.start))
    return
  }
  if (d.moved) {
    if (d.current && JSON.stringify(d.current) !== JSON.stringify(d.points))
      void props.lane.edit(d.current, d.origin, true)
    else props.lane.cancel(d.origin)
  } else if (manual.value) {
    if (!d.segment) removePointAtIndex(d.pointIndex)
    else {
      const next = insertTempoPoint(d.points, d.insertSec)
      if (next !== d.points) void props.lane.edit(next, d.origin)
    }
  }
}
function removePointAtIndex(index: number) {
  const points = effectivePoints.value
  if (
    !manual.value ||
    props.lane.disabled.value ||
    dragState.value ||
    index <= 0 ||
    index >= points.length - 1
  )
    return
  void props.lane.edit(points.filter((_, i) => i !== index))
}
function adjustPointBpm(index: number, step: number) {
  if (dragState.value || props.lane.disabled.value || props.lane.mode.value === 'fixed') return
  const points = effectivePoints.value
  if (!points[index]) return
  const bpm = clampNumber(
    Number((points[index].bpm + step).toFixed(2)),
    2,
    Math.max(200, defaultBpm.value * 2)
  )
  const next = moveTempoPoint(points, index, bpm, resolveLockedPointSec(points, index, bpm))
  if (next !== points) void props.lane.edit(next)
}
function stepPointBpm(event: KeyboardEvent, index: number, step: number) {
  if (event.repeat) return
  adjustPointBpm(index, step)
}
function stepPointSec(event: KeyboardEvent, index: number, stepSec: number) {
  if (event.repeat || !manual.value || dragState.value || props.lane.disabled.value) return
  const points = effectivePoints.value
  if (index <= 0 || index >= points.length - 1 || !points[index]) return
  const sec = roundTrackTempoSec(points[index].sec + stepSec)
  const next = moveTempoPoint(points, index, points[index].bpm, sec)
  if (next !== points) void props.lane.edit(next)
}
function handlePointBpmWheel(event: WheelEvent, index: number) {
  const step = (event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 0.1 : 1)
  adjustPointBpm(index, step)
}
function resetPointBpmAtIndex(index: number) {
  if (dragState.value || props.lane.disabled.value || props.lane.mode.value === 'fixed') return
  const points = effectivePoints.value
  const targetBpm = Number(defaultBpm.value.toFixed(2))
  if (!points[index] || Math.abs(points[index].bpm - targetBpm) < 0.005) return
  const next = moveTempoPoint(
    points,
    index,
    targetBpm,
    resolveLockedPointSec(points, index, targetBpm)
  )
  if (next !== points) void props.lane.edit(next)
}
function resetPointBpm(event: KeyboardEvent, index: number) {
  if (event.repeat) return
  resetPointBpmAtIndex(index)
}
function focusBoundaryPoint(edge: 'first' | 'last') {
  const points = effectivePoints.value
  if (!points.length) return
  const targetIdx = edge === 'first' ? 0 : points.length - 1
  const btn = stageRef.value?.querySelector<HTMLButtonElement>(
    `button[data-master-bpm-point="${targetIdx}"]`
  )
  btn?.focus({ preventScroll: true })
}
function stepPointFocus(index: number, delta: 1 | -1) {
  const nextIdx = index + delta
  const btn = stageRef.value?.querySelector<HTMLButtonElement>(
    `button[data-master-bpm-point="${nextIdx}"]`
  )
  btn?.focus({ preventScroll: true })
}
watch(() => props.playlistId, stop, { flush: 'sync' })

onBeforeUnmount(() => {
  if (gridCanvasRaf) {
    cancelAnimationFrame(gridCanvasRaf)
    gridCanvasRaf = 0
  }
  stop()
})

onMounted(() => {
  scheduleGridCanvasDraw()
})

watch(
  () => [
    props.visible,
    props.expanded,
    props.isLightTheme,
    props.timelineScrollLeft,
    props.timelineViewportWidth,
    props.heightPx,
    props.renderZoomLevel,
    props.timelineContentWidth,
    visibleGridLines.value
      .map((line) => `${line.level}:${Number(line.leftPx).toFixed(4)}`)
      .join('|')
  ],
  () => {
    scheduleGridCanvasDraw()
  },
  { immediate: true, flush: 'post' }
)

watch(
  () => props.expanded,
  (expanded) => {
    if (expanded) {
      scheduleGridCanvasDraw()
      return
    }
    abort()
  }
)
</script>

<template>
  <div
    v-if="shouldShowLane"
    class="timeline-master-bpm"
    :class="{ 'is-expanded': props.expanded }"
    :style="laneStyle"
  >
    <div v-if="props.expanded" ref="stageRef" class="timeline-master-bpm__stage">
      <canvas
        ref="gridCanvasRef"
        class="timeline-master-bpm__grid-canvas"
        :style="gridCanvasStyle"
      ></canvas>

      <div
        class="timeline-master-bpm__stage-hit-area"
        @mousedown.stop.prevent="begin($event)"
        @mousemove="hover"
        @mouseleave="ghostPointState = null"
        @contextmenu.stop.prevent="context($event)"
      ></div>

      <svg
        class="timeline-master-bpm__svg"
        :viewBox="`0 0 ${Math.max(1, timelineContentWidth)} ${Math.max(1, plotHeightPx)}`"
        preserveAspectRatio="none"
      >
        <line
          class="timeline-master-bpm__midline"
          :x1="TIMELINE_SIDE_PADDING_PX"
          :y1="resolvePlotYPx(50)"
          :x2="Math.max(TIMELINE_SIDE_PADDING_PX, timelineContentWidth - TIMELINE_SIDE_PADDING_PX)"
          :y2="resolvePlotYPx(50)"
        ></line>
        <polygon class="timeline-master-bpm__fill" :points="bpmPolygon"></polygon>
        <polyline class="timeline-master-bpm__line" :points="bpmPolyline"></polyline>
      </svg>

      <div
        v-if="ghostPointDot"
        class="timeline-master-bpm__ghost-point"
        :style="{ left: `${ghostPointDot.xPx}px`, top: `${ghostPointDot.yPx}px` }"
      >
        <span
          class="timeline-master-bpm__point-label timeline-master-bpm__ghost-label"
          :class="`is-${ghostPointDot.labelPlacement}`"
          :style="labelViewportStyle(ghostPointDot.xPx)"
        >
          {{ formatBpmLabel(ghostPointDot.bpm) }}
        </span>
      </div>

      <div
        v-if="props.playheadVisible"
        class="timeline-master-bpm__playhead-chip"
        :style="playheadMarkerStyle"
      >
        {{ currentBpmText }}
      </div>

      <div class="timeline-master-bpm__points">
        <div
          v-for="point in pointDots"
          :key="`mix-bpm-${point.index}`"
          class="timeline-master-bpm__point-wrap"
          :style="{ left: `${point.xPx}px`, top: `${point.yPx}px` }"
        >
          <bubbleBoxTrigger
            tag="button"
            class="timeline-master-bpm__point"
            :data-master-bpm-point="point.index"
            :class="[
              {
                'is-pivot': point.index === pivotIndex,
                'is-boundary': point.isBoundary,
                'is-active': point.isActive,
                'is-auto': point.isAuto
              },
              point.edge ? `is-edge-${point.edge}` : ''
            ]"
            :title="resolvePointTooltip(point)"
            :aria-label="resolvePointTooltip(point)"
            :show-delay="250"
            :max-width="240"
            type="button"
            @focus="focusedPointIndex = point.index"
            @blur="focusedPointIndex === point.index && (focusedPointIndex = null)"
            @mousedown.stop.prevent="begin($event, point.index)"
            @dblclick.stop.prevent="
              point.isBoundary ? resetPointBpmAtIndex(point.index) : removePointAtIndex(point.index)
            "
            @wheel.prevent.stop="handlePointBpmWheel($event, point.index)"
            @keydown.up.exact.stop.prevent="stepPointBpm($event, point.index, 1)"
            @keydown.down.exact.stop.prevent="stepPointBpm($event, point.index, -1)"
            @keydown.page-up.exact.stop.prevent="stepPointBpm($event, point.index, 5)"
            @keydown.page-down.exact.stop.prevent="stepPointBpm($event, point.index, -5)"
            @keydown.shift.up.stop.prevent="stepPointBpm($event, point.index, 0.1)"
            @keydown.shift.down.stop.prevent="stepPointBpm($event, point.index, -0.1)"
            @keydown.left.exact.stop.prevent="stepPointSec($event, point.index, -0.5)"
            @keydown.right.exact.stop.prevent="stepPointSec($event, point.index, 0.5)"
            @keydown.shift.left.stop.prevent="stepPointSec($event, point.index, -0.05)"
            @keydown.shift.right.stop.prevent="stepPointSec($event, point.index, 0.05)"
            @keydown.home.exact.stop.prevent="resetPointBpm($event, point.index)"
            @keydown.alt.home.stop.prevent="focusBoundaryPoint('first')"
            @keydown.alt.end.stop.prevent="focusBoundaryPoint('last')"
            @keydown.0.exact.stop.prevent="resetPointBpm($event, point.index)"
            @keydown.[.exact.stop.prevent="stepPointFocus(point.index, -1)"
            @keydown.].exact.stop.prevent="stepPointFocus(point.index, 1)"
            @keydown.delete.stop.prevent="!$event.repeat && removePointAtIndex(point.index)"
            @keydown.backspace.stop.prevent="!$event.repeat && removePointAtIndex(point.index)"
            @contextmenu.stop.prevent="context($event, point.index)"
          ></bubbleBoxTrigger>
          <span
            v-if="point.isActive"
            class="timeline-master-bpm__point-label"
            :class="`is-${point.labelPlacement}`"
            :style="labelViewportStyle(point.xPx)"
          >
            {{ formatBpmLabel(point.bpm) }}
          </span>
        </div>
      </div>
    </div>

    <div
      v-else
      ref="stageRef"
      class="timeline-master-bpm__collapsed-stage"
      tabindex="0"
      role="button"
      :aria-label="currentBpmText"
      @mousedown.stop.prevent
      @click.stop.prevent
      @dblclick.stop.prevent="emit('expand')"
      @keydown.enter.stop.prevent="emit('expand')"
      @keydown.space.stop.prevent="emit('expand')"
      @contextmenu.stop.prevent="context($event)"
    >
      <svg
        class="timeline-master-bpm__collapsed-line"
        :viewBox="`0 0 ${Math.max(1, timelineContentWidth)} ${Math.max(1, plotHeightPx)}`"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline :points="bpmPolyline" vector-effect="non-scaling-stroke" />
      </svg>
      <template v-if="collapsedPointChips.length">
        <div
          v-for="chip in collapsedPointChips"
          :key="chip.key"
          class="timeline-master-bpm__collapsed-chip"
          :style="{ left: `${chip.xPx}px`, width: `${chip.width}px` }"
        >
          {{ chip.label }}
        </div>
      </template>
      <div v-else class="timeline-master-bpm__collapsed-readout">{{ currentBpmText }}</div>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./MixtapeGlobalBpmEditor.scss"></style>
