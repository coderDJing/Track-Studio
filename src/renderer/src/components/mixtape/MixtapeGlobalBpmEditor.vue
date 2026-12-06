<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'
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
  applyMixtapeGlobalTempoTargetsToTracks,
  normalizeMixtapeGlobalBpmEnvelopePoints,
  resolveDefaultGlobalBpmFromTracks,
  resolveMixtapeGlobalBpmVisualRange,
  sampleMixtapeGlobalBpmAtSec
} from '@renderer/composables/mixtape/mixtapeGlobalTempoModel'
import { createMixtapeMasterGrid } from '@renderer/composables/mixtape/mixtapeMasterGrid'
import {
  applyMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec,
  mixtapeStudioTempoPreset
} from '@renderer/composables/mixtape/mixtapeGlobalTempoState'
import {
  mapTrackBpmToYPercent,
  mapTrackBpmYPercentToValue
} from '@renderer/composables/mixtape/trackTempoVisual'
import {
  BPM_POINT_SEC_EPSILON,
  formatTrackBpmDisplay,
  normalizeTrackBpmValue,
  roundTrackTempoSec
} from '@renderer/composables/mixtape/trackTempoModel'
import {
  MASTER_BPM_DRAG_STEP_PX,
  buildTrackStartBeatById,
  buildTrackTargetSignature,
  clonePoints,
  cloneTracks,
  resolveLockedPointSec,
  resolveTrackStartSec
} from './mixtapeGlobalBpmEditorShared'
import type { MixtapeBpmPoint, MixtapeTrack } from '@renderer/composables/mixtape/types'
import type { BpmDragPointer } from './mixtapeGlobalBpmEditorShared'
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
  playheadSec: number
  playheadVisible: boolean
  timelineContentWidth: number
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
  pushExternalUndoStep: (undo: (() => boolean) | null | undefined) => void
  onTracksSync?: (nextTracks: MixtapeTrack[]) => void
  onEnvelopePreviewChanged?: () => void
  onEnvelopeCommitted?: () => void
}>()

const emit = defineEmits<{ saveFailed: [] }>()

type DragState = {
  pointIndex: number
  undoPoints: MixtapeBpmPoint[]
  basePoints: MixtapeBpmPoint[]
  beforeTracks: MixtapeTrack[]
  startBeatByTrackId: Map<string, number>
  startPointer?: BpmDragPointer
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

const dragState = ref<DragState | null>(null)
const ghostPointState = ref<{ sec: number; bpm: number } | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const gridCanvasRef = ref<HTMLCanvasElement | null>(null)
let dragListeners: AbortController | null = null
let previewTrackSyncRaf = 0
let gridCanvasRaf = 0
let pendingTrackStartSecPersist = new Map<string, number>()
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

const effectivePoints = computed<MixtapeBpmPoint[]>(() =>
  normalizeMixtapeGlobalBpmEnvelopePoints(
    mixtapeGlobalTempoEnvelope.value,
    timelineDurationSec.value,
    defaultBpm.value
  )
)

const visualRange = computed(() =>
  resolveMixtapeGlobalBpmVisualRange({
    tracks: props.tracks,
    points: effectivePoints.value
  })
)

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
    const isActive = dragIndex === index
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
  return {
    xPx,
    yPx: resolvePlotYPx(y)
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
  clampNumber(Number(props.playheadSec) || 0, 0, Math.max(0, timelineDurationSec.value))
)

const currentBpmValue = computed(() =>
  sampleMixtapeGlobalBpmAtSec(effectivePoints.value, currentPlayheadSec.value, defaultBpm.value)
)

const formatBpmLabel = (value: number) => formatTrackBpmDisplay(value, '--')
const resolvePointTooltip = (point: PointDot) =>
  t(
    point.isBoundary
      ? 'mixtape.masterTempoLaneBoundaryTooltip'
      : 'mixtape.masterTempoLanePointTooltip',
    {
      bpm: formatBpmLabel(point.bpm)
    }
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

const queueTrackStartSecPersist = (beforeTracks: MixtapeTrack[], afterTracks: MixtapeTrack[]) => {
  const beforeStartSecById = new Map(
    beforeTracks.map((track) => [track.id, resolveTrackStartSec(track)])
  )
  for (const track of afterTracks) {
    const itemId = String(track.id || '').trim()
    if (!itemId) continue
    const beforeStartSec = beforeStartSecById.get(itemId) ?? 0
    const afterStartSec = resolveTrackStartSec(track)
    if (Math.abs(beforeStartSec - afterStartSec) <= 0.0001) {
      continue
    }
    pendingTrackStartSecPersist.set(itemId, afterStartSec)
  }
}

const applyPoints = (points: MixtapeBpmPoint[]) => {
  const nextPoints = normalizeMixtapeGlobalBpmEnvelopePoints(
    points,
    timelineDurationSec.value,
    defaultBpm.value
  )
  applyMixtapeGlobalTempoSnapshot({
    playlistId: props.playlistId,
    snapshot: {
      bpmEnvelope: nextPoints,
      bpmEnvelopeDurationSec: timelineDurationSec.value,
      gridPhaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value
    },
    source: 'user'
  })
  props.onEnvelopePreviewChanged?.()
}

const persistEdit = async (tracks: MixtapeTrack[]) => {
  const playlistId = String(props.playlistId || '').trim()
  if (!playlistId || !window?.electron?.ipcRenderer?.invoke) return
  const pendingStarts = pendingTrackStartSecPersist
  const startSecEntries = Array.from(pendingStarts.entries()).map(([itemId, startSec]) => ({
    itemId,
    startSec
  }))
  const durationSec = durationForTracks(tracks)
  try {
    await window.electron.ipcRenderer.invoke('mixtape:project:save-tempo-edit', {
      entries: startSecEntries,
      playlistId,
      bpmEnvelope: normalizeMixtapeGlobalBpmEnvelopePoints(
        mixtapeGlobalTempoEnvelope.value,
        durationSec,
        defaultBpm.value
      ),
      bpmEnvelopeDurationSec: durationSec,
      gridPhaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value
    })
  } catch (error) {
    console.error('[mixtape] persist global bpm edit failed', { playlistId, error })
    if (props.playlistId === playlistId) emit('saveFailed')
    return
  }
  for (const entry of startSecEntries) {
    if (pendingStarts.get(entry.itemId) === entry.startSec) {
      pendingStarts.delete(entry.itemId)
    }
  }
}

const syncTrackTargets = (params?: {
  previousGlobalPoints?: MixtapeBpmPoint[]
  sourceTracks?: MixtapeTrack[]
  sourceStartBeatByTrackId?: Map<string, number>
  preview?: boolean
}) => {
  if (!effectivePoints.value.length) return props.tracks
  const previousGlobalPoints = params?.previousGlobalPoints || effectivePoints.value
  const sourceTracks = params?.sourceTracks || props.tracks
  const sourceStartBeatByTrackId =
    params?.sourceStartBeatByTrackId ||
    buildTrackStartBeatById(
      sourceTracks,
      previousGlobalPoints,
      defaultBpm.value,
      mixtapeGlobalTempoPhaseOffsetSec.value
    )
  const nextMasterGrid = createMixtapeMasterGrid({
    points: effectivePoints.value,
    phaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value,
    fallbackBpm: defaultBpm.value
  })
  const warpedTracks = sourceTracks.map((track) => {
    const trackId = String(track.id || '')
    const startBeat =
      sourceStartBeatByTrackId.get(trackId) ??
      nextMasterGrid.mapSecToBeats(resolveTrackStartSec(track))
    return {
      ...track,
      startSec: roundTrackTempoSec(nextMasterGrid.mapBeatsToSec(startBeat))
    }
  })
  const nextTracks = applyMixtapeGlobalTempoTargetsToTracks(warpedTracks, effectivePoints.value)
  const nextSignature = buildTrackTargetSignature(nextTracks)
  const currentSignature = buildTrackTargetSignature(props.tracks)
  const changedFromCurrent = nextSignature !== currentSignature

  if (!params?.preview) {
    queueTrackStartSecPersist(sourceTracks, nextTracks)
  }
  if (changedFromCurrent) {
    props.onTracksSync?.(nextTracks)
  }
  return nextTracks
}

const cancelPreviewTrackSync = () => {
  if (!previewTrackSyncRaf || typeof cancelAnimationFrame !== 'function') {
    previewTrackSyncRaf = 0
    return
  }
  cancelAnimationFrame(previewTrackSyncRaf)
  previewTrackSyncRaf = 0
}

const flushPreviewTrackSync = () => {
  previewTrackSyncRaf = 0
  const currentDragState = dragState.value
  if (!currentDragState) return
  syncTrackTargets({
    previousGlobalPoints: currentDragState.undoPoints,
    sourceTracks: currentDragState.beforeTracks,
    sourceStartBeatByTrackId: currentDragState.startBeatByTrackId,
    preview: true
  })
}

const schedulePreviewTrackSync = () => {
  if (typeof requestAnimationFrame !== 'function') {
    flushPreviewTrackSync()
    return
  }
  if (previewTrackSyncRaf) return
  previewTrackSyncRaf = requestAnimationFrame(() => {
    flushPreviewTrackSync()
  })
}

const pushUndoSnapshot = (beforePoints: MixtapeBpmPoint[], beforeTracks: MixtapeTrack[]) => {
  const starts = new Map(beforeTracks.map((track) => [track.id, track.startSec]))
  const snapshot = clonePoints(beforePoints)
  const playlistId = props.playlistId
  props.pushExternalUndoStep(() => {
    if (props.playlistId !== playlistId) return false
    applyMixtapeGlobalTempoSnapshot({
      playlistId: props.playlistId,
      snapshot: {
        bpmEnvelope: snapshot,
        bpmEnvelopeDurationSec: snapshot.at(-1)?.sec ?? timelineDurationSec.value,
        gridPhaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value
      },
      source: 'user'
    })
    const restoredTracks = applyMixtapeGlobalTempoTargetsToTracks(
      props.tracks.map((track) =>
        starts.has(track.id) ? { ...track, startSec: starts.get(track.id) } : track
      ),
      snapshot
    )
    queueTrackStartSecPersist(props.tracks, restoredTracks)
    props.onTracksSync?.(restoredTracks)
    props.onEnvelopePreviewChanged?.()
    props.onEnvelopeCommitted?.()
    void persistEdit(restoredTracks)
    return true
  })
}

const listenForPointDrag = () => {
  dragListeners?.abort()
  dragListeners = new AbortController()
  const { signal } = dragListeners
  window.addEventListener('mousemove', handleWindowMouseMove, { signal, passive: false })
  window.addEventListener(
    'mouseup',
    (event) => {
      if (event.button === 0) handleWindowMouseUp()
    },
    { signal }
  )
  window.addEventListener('blur', handleWindowMouseUp, { signal })
}

const resolvePointIndexFromEvent = (
  event: MouseEvent,
  pointIndex: number,
  startPointer?: BpmDragPointer
) => {
  event.preventDefault()
  event.stopPropagation()
  const currentPoints = clonePoints(effectivePoints.value)
  dragState.value = {
    pointIndex,
    undoPoints: currentPoints,
    basePoints: currentPoints,
    beforeTracks: cloneTracks(props.tracks),
    startBeatByTrackId: buildTrackStartBeatById(
      props.tracks,
      currentPoints,
      defaultBpm.value,
      mixtapeGlobalTempoPhaseOffsetSec.value
    ),
    startPointer
  }
  listenForPointDrag()
}

const resolveStagePointFromMouse = (event: MouseEvent) => {
  const target = stageRef.value
  const rect = target?.getBoundingClientRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  const xPx = clampNumber(event.clientX - rect.left, 0, rect.width)
  const yRatio = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
  const sec = Number(resolveTimelineSecByLocalXPx(xPx).toFixed(4))
  const bpm = Number(
    mapTrackBpmYPercentToValue(
      yRatio * 100,
      visualRange.value.baseBpm,
      visualRange.value.minBpm,
      visualRange.value.maxBpm
    ).toFixed(4)
  )
  return { sec, bpm, clientY: event.clientY }
}

const handleStageMouseMove = (event: MouseEvent) => {
  if (!shouldRenderEditor.value) return
  const point = resolveStagePointFromMouse(event)
  if (!point) return

  point.sec = resolveSnappedTimelineSec(point.sec)
  const lineBpm = sampleMixtapeGlobalBpmAtSec(effectivePoints.value, point.sec, defaultBpm.value)

  ghostPointState.value = {
    sec: point.sec,
    bpm: normalizeTrackBpmValue(lineBpm) ?? defaultBpm.value
  }
}

const handleStageMouseLeave = (_event: MouseEvent) => {
  ghostPointState.value = null
}

const handleStageMouseDown = (event: MouseEvent) => {
  if (!shouldRenderEditor.value || event.button !== 0) return

  if (event.detail < 2) return

  const point = resolveStagePointFromMouse(event)
  if (!point) return
  point.sec = resolveSnappedTimelineSec(point.sec)

  const points = effectivePoints.value
  const first = points.findIndex((item) => item.sec >= point.sec - BPM_POINT_SEC_EPSILON)
  if (first < 0) return
  let insertAt = first
  while (
    insertAt < points.length &&
    Math.abs(points[insertAt].sec - point.sec) <= BPM_POINT_SEC_EPSILON
  ) {
    insertAt++
  }
  if (insertAt > first) {
    const last = insertAt - 1
    if (first === 0 || last === points.length - 1 || last > first) {
      const nearest =
        Math.abs(points[first].bpm - point.bpm) <= Math.abs(points[last].bpm - point.bpm)
          ? first
          : last
      resolvePointIndexFromEvent(event, nearest, point)
      return
    }
    point.sec = points[first].sec
  }

  const bpm =
    normalizeTrackBpmValue(sampleMixtapeGlobalBpmAtSec(points, point.sec, defaultBpm.value)) ??
    defaultBpm.value
  const undoPoints = clonePoints(points)
  const nextPoints = clonePoints(points)
  nextPoints.splice(insertAt, 0, { sec: point.sec, bpm, source: 'manual' })
  applyPoints(nextPoints)
  dragState.value = {
    pointIndex: insertAt,
    undoPoints,
    basePoints: clonePoints(nextPoints),
    beforeTracks: cloneTracks(props.tracks),
    startBeatByTrackId: buildTrackStartBeatById(
      props.tracks,
      undoPoints,
      defaultBpm.value,
      mixtapeGlobalTempoPhaseOffsetSec.value
    ),
    startPointer: point
  }
  schedulePreviewTrackSync()
  listenForPointDrag()
}

const adjustPointValues = (basePoints: MixtapeBpmPoint[], index: number, deltaBpm: number) => {
  const point = basePoints[index]
  const bpm = normalizeTrackBpmValue(
    clampNumber(point.bpm + deltaBpm, visualRange.value.minBpm, visualRange.value.maxBpm)
  )
  if (bpm === null || bpm === point.bpm) return basePoints
  const nextPoints = clonePoints(basePoints)
  nextPoints[index] = { bpm, source: 'manual', sec: resolveLockedPointSec(basePoints, index, bpm) }
  return nextPoints
}

const handleWindowMouseMove = (event: MouseEvent) => {
  const currentDragState = dragState.value
  if (!currentDragState?.startPointer) return
  if (!(event.buttons & 1)) {
    handleWindowMouseUp()
    return
  }
  event.preventDefault()
  const deltaBpm =
    ((currentDragState.startPointer.clientY ?? event.clientY) - event.clientY) /
    MASTER_BPM_DRAG_STEP_PX

  applyPoints(adjustPointValues(currentDragState.basePoints, currentDragState.pointIndex, deltaBpm))
  schedulePreviewTrackSync()
}

const handleWindowMouseUp = () => {
  const currentDragState = dragState.value
  cancelPreviewTrackSync()
  dragState.value = null
  dragListeners?.abort()
  dragListeners = null
  if (!currentDragState) return
  const pointsChanged =
    JSON.stringify(currentDragState.undoPoints) !== JSON.stringify(effectivePoints.value)
  if (
    !pointsChanged &&
    buildTrackTargetSignature(props.tracks) ===
      buildTrackTargetSignature(currentDragState.beforeTracks)
  )
    return
  const tracks = syncTrackTargets({
    previousGlobalPoints: currentDragState.undoPoints,
    sourceTracks: currentDragState.beforeTracks,
    sourceStartBeatByTrackId: currentDragState.startBeatByTrackId
  })
  if (!pointsChanged) return
  props.onEnvelopeCommitted?.()
  void persistEdit(tracks)
  pushUndoSnapshot(currentDragState.undoPoints, currentDragState.beforeTracks)
}

const commitPointEdit = (nextPoints: MixtapeBpmPoint[]) => {
  const beforePoints = clonePoints(effectivePoints.value)
  const beforeTracks = props.tracks
  applyPoints(nextPoints)
  const tracks = syncTrackTargets({ previousGlobalPoints: beforePoints })
  props.onEnvelopeCommitted?.()
  void persistEdit(tracks)
  pushUndoSnapshot(beforePoints, beforeTracks)
}

const removePointAtIndex = (pointIndex: number) => {
  if (dragState.value || pointIndex <= 0 || pointIndex >= effectivePoints.value.length - 1) return
  commitPointEdit(effectivePoints.value.filter((_, index) => index !== pointIndex))
}

const stepPointBpm = (event: KeyboardEvent, index: number, step: number) => {
  if (event.repeat || dragState.value) return
  const points = effectivePoints.value
  const next = adjustPointValues(points, index, step)
  if (next[index].bpm !== points[index].bpm) commitPointEdit(next)
}

const handlePointMouseDown = (event: MouseEvent, index: number) => {
  if (event.button !== 0) return
  const pointer = resolveStagePointFromMouse(event)
  resolvePointIndexFromEvent(event, index, pointer || undefined)
}

watch(
  () => props.playlistId,
  () => {
    dragListeners?.abort()
    dragListeners = null
    cancelPreviewTrackSync()
    dragState.value = null
    pendingTrackStartSecPersist = new Map()
  },
  { flush: 'sync' }
)

onBeforeUnmount(() => {
  if (gridCanvasRaf) {
    cancelAnimationFrame(gridCanvasRaf)
    gridCanvasRaf = 0
  }
  cancelPreviewTrackSync()
  dragListeners?.abort()
  dragListeners = null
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
    if (dragState.value) {
      handleWindowMouseUp()
      return
    }
    cancelPreviewTrackSync()
    dragState.value = null
    dragListeners?.abort()
    dragListeners = null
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
        @mousedown.stop.prevent="handleStageMouseDown"
        @mousemove="handleStageMouseMove"
        @mouseleave="handleStageMouseLeave"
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
      ></div>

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
            :class="[
              {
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
            @mousedown.stop.prevent="handlePointMouseDown($event, point.index)"
            @keydown.up.exact.stop.prevent="stepPointBpm($event, point.index, 1)"
            @keydown.down.exact.stop.prevent="stepPointBpm($event, point.index, -1)"
            @keydown.delete.stop.prevent="!$event.repeat && removePointAtIndex(point.index)"
            @dblclick.stop.prevent="removePointAtIndex(point.index)"
            @contextmenu.stop.prevent="removePointAtIndex(point.index)"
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
      class="timeline-master-bpm__collapsed-stage"
      @mousedown.stop.prevent
      @click.stop.prevent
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
