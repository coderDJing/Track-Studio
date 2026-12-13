import type { Ref } from 'vue'
import type { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type {
  MixtapeTrack,
  MixtapeWaveformStemId,
  RawWaveformData,
  SerializedTrackTempoSnapshot,
  TimelineLayoutSnapshot,
  TimelineRenderPayload,
  TimelineTrackLayout,
  WaveformPreRenderTask
} from './types'
import { MIXTAPE_SUMMARY_ZOOM, RAW_WAVEFORM_MIN_ZOOM, WAVEFORM_TILE_WIDTH } from './constants'
import { projectPreRenderRange } from './timelinePixelMath'

export type WorkerWaveformPreRenderTask = {
  cacheKey: string
  filePath: string
  stemId: MixtapeWaveformStemId
  zoom: number
  tileIndex: number
  tileStart: number
  tileWidth: number
  trackWidth: number
  durationSeconds: number
  tempoSnapshot: SerializedTrackTempoSnapshot
  laneHeight: number
  pixelRatio: number
  timeMapSignature?: string
}

export type TimelinePreRenderTaskContext = {
  tracks: Ref<MixtapeTrack[]>
  normalizedRenderZoom: Ref<number>
  useRawWaveform: Ref<boolean>
  timelineScrollRef: Ref<InstanceType<typeof OverlayScrollbarsComponent> | null>
  timelineViewportWidth: Ref<number>
  timelineViewportHeight: Ref<number>
  timelineScrollLeft: Ref<number>
  timelineScrollTop: Ref<number>
  waveformDataMap: { get: (path: string) => unknown }
  rawWaveformDataMap: { get: (path: string) => RawWaveformData | null | undefined }
  waveformTileCache: Map<string, { source: CanvasImageSource; used: number }>
  waveformTilePending: Set<string>
  resolveRenderZoomLevel: (zoom: number) => number
  resolveRenderPxPerSec: (zoom: number) => number
  buildSequentialLayoutForZoom: (zoom: number) => TimelineLayoutSnapshot
  forEachVisibleLayoutItem: (
    snapshot: TimelineLayoutSnapshot,
    startX: number,
    endX: number,
    visitor: (item: TimelineTrackLayout) => void
  ) => void
  resolveLaneHeightForZoom: (zoom: number) => number
  resolveWaveformSubLaneMetrics: (
    laneHeight: number,
    laneIndex: number,
    laneCount: number
  ) => { height: number }
  resolveTrackWaveformSources: (track: MixtapeTrack) => Array<{
    filePath: string
    stemId: MixtapeWaveformStemId
    laneIndex: number
    laneCount: number
  }>
  buildTrackRenderContext: (
    track: MixtapeTrack,
    options: {
      renderZoomValue: number
      waveformFilePath: string
      waveformStemId: MixtapeWaveformStemId
      laneHeight: number
    }
  ) => WaveformPreRenderTask['ctx']
  buildWaveformTileCacheKey: (
    filePath: string,
    stemId: MixtapeWaveformStemId,
    tileIndex: number,
    zoom: number,
    tileWidth: number,
    laneHeight: number,
    pixelRatio: number,
    timeMapSignature?: string
  ) => string
  buildTimelineRenderPayload: (
    widthPx: number,
    heightPx: number,
    startX: number,
    startY: number,
    zoom: number
  ) => TimelineRenderPayload | null
}

const resolvePreRenderZoomLevels = (ctx: TimelinePreRenderTaskContext) => {
  const levels = new Set([ctx.resolveRenderZoomLevel(ctx.normalizedRenderZoom.value)])
  if (MIXTAPE_SUMMARY_ZOOM > 0) levels.add(ctx.resolveRenderZoomLevel(MIXTAPE_SUMMARY_ZOOM))
  return Array.from(levels)
}

const resolvePreRenderRange = (
  ctx: TimelinePreRenderTaskContext,
  currentZoomValue: number,
  targetZoomValue: number,
  totalWidth: number
) => {
  const viewport =
    (ctx.timelineScrollRef.value?.osInstance()?.elements().viewport as HTMLElement | undefined) ||
    null
  const width = Math.max(0, Math.floor(viewport?.clientWidth || ctx.timelineViewportWidth.value))
  const scrollLeft = Math.max(
    0,
    Math.floor(viewport?.scrollLeft || ctx.timelineScrollLeft.value || 0)
  )
  return projectPreRenderRange(
    width,
    scrollLeft,
    totalWidth,
    ctx.resolveRenderPxPerSec(currentZoomValue),
    ctx.resolveRenderPxPerSec(targetZoomValue)
  )
}

export const buildWaveformPreRenderQueueFromContext = (
  ctx: TimelinePreRenderTaskContext
): WaveformPreRenderTask[] => {
  const queue: WaveformPreRenderTask[] = []
  if (!ctx.tracks.value.length) return queue
  const pixelRatio = window.devicePixelRatio || 1
  const currentZoomValue = ctx.normalizedRenderZoom.value
  const levels = resolvePreRenderZoomLevels(ctx)
  for (const level of levels) {
    const renderZoomValue = ctx.resolveRenderZoomLevel(level)
    const snapshot = ctx.buildSequentialLayoutForZoom(renderZoomValue)
    const { totalWidth } = snapshot
    const range = resolvePreRenderRange(ctx, currentZoomValue, renderZoomValue, totalWidth)
    if (range.end <= range.start) continue
    ctx.forEachVisibleLayoutItem(snapshot, range.start, range.end, (item) => {
      const track = item.track
      const waveformSources = ctx.resolveTrackWaveformSources(track)
      if (!waveformSources.length) return
      const laneMetrics = ctx.resolveLaneHeightForZoom(renderZoomValue)
      const trackStartX = item.startX
      const trackEndX = trackStartX + item.width
      const visibleStart = Math.max(trackStartX, range.start)
      const visibleEnd = Math.min(trackEndX, range.end)
      if (visibleEnd <= visibleStart) return
      const localStart = visibleStart - trackStartX
      const localEnd = visibleEnd - trackStartX
      const tileStartIndex = Math.max(0, Math.floor(localStart / WAVEFORM_TILE_WIDTH))
      const tileEndIndex = Math.max(
        tileStartIndex,
        Math.floor(Math.max(0, localEnd - 1) / WAVEFORM_TILE_WIDTH)
      )

      for (const waveformSource of waveformSources) {
        const filePath = waveformSource.filePath
        if (!filePath) continue
        const data = ctx.waveformDataMap.get(filePath)
        const raw = ctx.rawWaveformDataMap.get(filePath)
        const isSummary = renderZoomValue <= MIXTAPE_SUMMARY_ZOOM + 0.0001
        if (!data && !raw && !isSummary) continue
        if (
          ctx.useRawWaveform.value &&
          renderZoomValue >= RAW_WAVEFORM_MIN_ZOOM &&
          !raw &&
          !isSummary
        ) {
          continue
        }
        const subLane = ctx.resolveWaveformSubLaneMetrics(
          laneMetrics,
          waveformSource.laneIndex,
          waveformSource.laneCount
        )
        const renderCtx = ctx.buildTrackRenderContext(track, {
          renderZoomValue,
          waveformFilePath: filePath,
          waveformStemId: waveformSource.stemId,
          laneHeight: subLane.height
        })
        if (!renderCtx.trackWidth || !Number.isFinite(renderCtx.trackWidth)) continue
        const height = Math.max(1, Math.floor(renderCtx.laneHeight))
        for (let tileIndex = tileStartIndex; tileIndex <= tileEndIndex; tileIndex += 1) {
          const tileStart = tileIndex * WAVEFORM_TILE_WIDTH
          const tileWidth = Math.max(
            0,
            Math.min(WAVEFORM_TILE_WIDTH, renderCtx.trackWidth - tileStart)
          )
          if (!tileWidth) continue
          const cacheKey = ctx.buildWaveformTileCacheKey(
            filePath,
            waveformSource.stemId,
            tileIndex,
            renderZoomValue,
            Math.max(1, Math.floor(tileWidth)),
            height,
            pixelRatio,
            renderCtx.tempoSnapshot.signature
          )
          if (ctx.waveformTileCache.has(cacheKey) || ctx.waveformTilePending.has(cacheKey)) continue
          queue.push({
            ctx: renderCtx,
            tile: { index: tileIndex, start: tileStart, width: tileWidth },
            cacheKey
          })
        }
      }
    })
  }
  return queue
}

export const buildWorkerPreRenderTasksFromContext = (
  ctx: TimelinePreRenderTaskContext
): WorkerWaveformPreRenderTask[] => {
  const tasks: WorkerWaveformPreRenderTask[] = []
  if (!ctx.tracks.value.length) return tasks
  const pixelRatio = window.devicePixelRatio || 1
  const currentZoomValue = ctx.normalizedRenderZoom.value
  const levels = resolvePreRenderZoomLevels(ctx)
  for (const level of levels) {
    const snapshot = ctx.buildSequentialLayoutForZoom(level)
    const { totalWidth } = snapshot
    const range = resolvePreRenderRange(ctx, currentZoomValue, level, totalWidth)
    if (range.end <= range.start) continue
    ctx.forEachVisibleLayoutItem(snapshot, range.start, range.end, (item) => {
      const track = item.track
      const waveformSources = ctx.resolveTrackWaveformSources(track)
      if (!waveformSources.length) return
      const laneMetrics = ctx.resolveLaneHeightForZoom(level)
      const trackStartX = item.startX
      const trackEndX = trackStartX + item.width
      const visibleStart = Math.max(trackStartX, range.start)
      const visibleEnd = Math.min(trackEndX, range.end)
      if (visibleEnd <= visibleStart) return
      const localStart = visibleStart - trackStartX
      const localEnd = visibleEnd - trackStartX
      const tileStartIndex = Math.max(0, Math.floor(localStart / WAVEFORM_TILE_WIDTH))
      const tileEndIndex = Math.max(
        tileStartIndex,
        Math.floor(Math.max(0, localEnd - 1) / WAVEFORM_TILE_WIDTH)
      )

      for (const waveformSource of waveformSources) {
        const filePath = waveformSource.filePath
        if (!filePath) continue
        const data = ctx.waveformDataMap.get(filePath)
        const raw = ctx.rawWaveformDataMap.get(filePath)
        const isSummary = level <= MIXTAPE_SUMMARY_ZOOM + 0.0001
        if (!data && !raw && !isSummary) continue
        if (ctx.useRawWaveform.value && level >= RAW_WAVEFORM_MIN_ZOOM && !raw && !isSummary) {
          continue
        }
        const subLane = ctx.resolveWaveformSubLaneMetrics(
          laneMetrics,
          waveformSource.laneIndex,
          waveformSource.laneCount
        )
        const renderCtx = ctx.buildTrackRenderContext(track, {
          renderZoomValue: level,
          waveformFilePath: filePath,
          waveformStemId: waveformSource.stemId,
          laneHeight: subLane.height
        })
        if (!renderCtx.trackWidth || !Number.isFinite(renderCtx.trackWidth)) continue
        const height = Math.max(1, Math.floor(renderCtx.laneHeight))
        for (let tileIndex = tileStartIndex; tileIndex <= tileEndIndex; tileIndex += 1) {
          const tileStart = tileIndex * WAVEFORM_TILE_WIDTH
          const tileWidth = Math.max(
            0,
            Math.min(WAVEFORM_TILE_WIDTH, renderCtx.trackWidth - tileStart)
          )
          if (!tileWidth) continue
          const cacheKey = ctx.buildWaveformTileCacheKey(
            filePath,
            waveformSource.stemId,
            tileIndex,
            level,
            Math.max(1, Math.floor(tileWidth)),
            height,
            pixelRatio,
            renderCtx.tempoSnapshot.signature
          )
          tasks.push({
            cacheKey,
            filePath,
            stemId: waveformSource.stemId,
            zoom: level,
            tileIndex,
            tileStart,
            tileWidth,
            trackWidth: renderCtx.trackWidth,
            durationSeconds: renderCtx.sourceDurationSeconds,
            tempoSnapshot: renderCtx.tempoSnapshot,
            laneHeight: renderCtx.laneHeight,
            pixelRatio,
            timeMapSignature: renderCtx.tempoSnapshot.signature
          })
        }
      }
    })
  }
  return tasks
}

export const buildWorkerFramePreRenderTasksFromContext = (
  ctx: TimelinePreRenderTaskContext
): TimelineRenderPayload[] => {
  const tasks: TimelineRenderPayload[] = []
  if (!ctx.tracks.value.length) return tasks
  const viewport =
    (ctx.timelineScrollRef.value?.osInstance()?.elements().viewport as HTMLElement | undefined) ||
    null
  const widthPx = Math.max(0, Math.floor(viewport?.clientWidth || ctx.timelineViewportWidth.value))
  const heightPx = Math.max(
    0,
    Math.floor(viewport?.clientHeight || ctx.timelineViewportHeight.value)
  )
  if (!widthPx || !heightPx) return tasks
  const startX = Math.round(viewport?.scrollLeft || ctx.timelineScrollLeft.value || 0)
  const startY = Math.round(viewport?.scrollTop || ctx.timelineScrollTop.value || 0)
  const levels = resolvePreRenderZoomLevels(ctx)
  for (const level of levels) {
    const payload = ctx.buildTimelineRenderPayload(widthPx, heightPx, startX, startY, level)
    if (payload) tasks.push(payload)
  }
  return tasks
}
