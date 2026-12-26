import type { Ref } from 'vue'
import { PREVIEW_MAX_SAMPLES_PER_PIXEL } from '@renderer/components/MixtapeBeatAlignDialog.constants'
import type { createHorizontalBrowseLiveCanvasBuffers } from './horizontalBrowseLiveCanvasBuffers'
import type { UseHorizontalBrowseRawWaveformCanvasOptions } from './horizontalBrowseRawWaveformCanvasTypes'
import type { HorizontalBrowseLiveWaveformRenderPayload } from './horizontalBrowseRawWaveformDraw'
import { createHorizontalBrowseRawWaveformDragPresentation } from './horizontalBrowseRawWaveformDragPresentation'
import type { createHorizontalBrowseRawWaveformDragReleaseState } from './horizontalBrowseRawWaveformDragReleaseState'
import { hasHorizontalBrowseDrawableRawFrames } from './horizontalBrowseRawWaveformRenderPayload'
import type { createHorizontalBrowseRawWaveformSurfaceVisibility } from './horizontalBrowseRawWaveformSurfaceVisibility'
import type { createHorizontalBrowseStableCanvasPresentationController } from './horizontalBrowseStableCanvasPresentation'

export const createHorizontalBrowseRawWaveformDragSession = (params: {
  options: UseHorizontalBrowseRawWaveformCanvasOptions
  wrapRef: Ref<HTMLDivElement | null>
  liveCanvasBuffers: ReturnType<typeof createHorizontalBrowseLiveCanvasBuffers>
  dragReleaseState: ReturnType<typeof createHorizontalBrowseRawWaveformDragReleaseState>
  surfaceVisibility: ReturnType<typeof createHorizontalBrowseRawWaveformSurfaceVisibility>
  stablePresentation: ReturnType<typeof createHorizontalBrowseStableCanvasPresentationController>
  stopWorkerPlayback: () => void
  resolveStableWaveformSource: () => boolean
  resolvePlaybackAlignedStart: (seconds: number) => number
  resolveRenderedCanvasViewportStartSec: () => number | null
  resolveVisibleDurationSec: () => number
  getLastRenderedRange: () => { startSec: number | null; durationSec: number | null }
  clearStableRevisionReplacementState: () => void
  resetDragTrackingFlags: () => void
  setLinkedReleaseActivation: (value: 'linked' | 'stable' | null) => void
  bumpRenderToken: () => void
  applyDisplayViewport: (startSec: number, durationSec: number) => boolean
  syncDisplayViewportFromRenderedCanvas: () => boolean
  queueLiveWaveformRender: (payload: HorizontalBrowseLiveWaveformRenderPayload) => boolean
}) => {
  const {
    options,
    wrapRef,
    liveCanvasBuffers,
    dragReleaseState,
    surfaceVisibility,
    stablePresentation
  } = params

  const dragPresentation = createHorizontalBrowseRawWaveformDragPresentation({
    getViewportStartSec: () => options.previewStartSec.value,
    // 只在双轨分块画布中预绘，提前量小于拖动帧两侧各半屏的保护区。
    prefetchLeadSec: () =>
      options.waveformLayout() !== 'full' && liveCanvasBuffers.isActiveTiled()
        ? params.resolveVisibleDurationSec() * 0.2
        : 0,
    requestFrame: (viewportStartSec, prefetch) => {
      const rawData = options.rawData.value
      if (!hasHorizontalBrowseDrawableRawFrames(rawData)) return
      params.queueLiveWaveformRender({
        rangeStartSec: viewportStartSec,
        rangeDurationSec: params.resolveVisibleDurationSec(),
        rawData,
        maxSamplesPerPixel: PREVIEW_MAX_SAMPLES_PER_PIXEL,
        allowScrollReuse: false,
        preferRawPeaksOnly: false,
        dragPresentation: prefetch ? 'prefetch' : 'immediate'
      })
    },
    present: (offset, viewportStartSec) => {
      liveCanvasBuffers.applyPresentationOffset(offset, true)
      params.applyDisplayViewport(viewportStartSec, params.resolveVisibleDurationSec())
    }
  })

  const beginDragCanvasPresentation = () => {
    const fromLivePlayback = options.playing.value && !params.resolveStableWaveformSource()
    const viewportStartSec = fromLivePlayback
      ? params.resolvePlaybackAlignedStart(Number(options.currentSeconds()) || 0)
      : params.resolveRenderedCanvasViewportStartSec()
    params.resetDragTrackingFlags()
    dragReleaseState.reset()
    surfaceVisibility.clearPreservedSurface()
    params.clearStableRevisionReplacementState()
    stablePresentation.stopPlayback()
    params.stopWorkerPlayback()
    const duration = params.resolveVisibleDurationSec()
    const lastRange = params.getLastRenderedRange()
    const rangeStartSec = fromLivePlayback ? viewportStartSec : lastRange.startSec
    const rangeDurationSec = fromLivePlayback ? duration : lastRange.durationSec
    const width = wrapRef.value?.clientWidth ?? 0
    dragPresentation.start(
      viewportStartSec === null || rangeStartSec === null || rangeDurationSec === null
        ? null
        : {
            viewportStartSec,
            minViewportStartSec: Math.min(viewportStartSec, rangeStartSec),
            maxViewportStartSec: Math.max(
              viewportStartSec,
              rangeStartSec + rangeDurationSec - duration
            ),
            pixelsPerSec: width / duration,
            offsetCssPx: liveCanvasBuffers.resolveActiveTranslateX()
          },
      fromLivePlayback
    )
    return {
      viewportStartSec
    }
  }

  const endDragCanvasPresentation = (viewportStartSec?: number, linkedRelease = false) => {
    if (!dragPresentation.isActive()) {
      return {
        requiresRender: false
      }
    }
    const safeViewportStartSec = Number.isFinite(Number(viewportStartSec))
      ? Number(viewportStartSec)
      : null
    params.setLinkedReleaseActivation(
      linkedRelease ? 'linked' : options.linkedGridActive?.() === true ? 'stable' : null
    )
    if (dragPresentation.stop(safeViewportStartSec)) params.bumpRenderToken()
    dragReleaseState.resetForDragEnd(safeViewportStartSec)
    if (
      safeViewportStartSec !== null &&
      params.resolveStableWaveformSource() &&
      stablePresentation.applyViewportRangeStart(safeViewportStartSec)
    ) {
      dragReleaseState.reset()
      surfaceVisibility.preserveUntilNextReady()
      params.syncDisplayViewportFromRenderedCanvas()
      return {
        requiresRender: true
      }
    }
    dragReleaseState.startPending(safeViewportStartSec)
    surfaceVisibility.preserveUntilNextReady()
    return {
      requiresRender: true
    }
  }

  return {
    dragPresentation,
    beginDragCanvasPresentation,
    endDragCanvasPresentation
  }
}
