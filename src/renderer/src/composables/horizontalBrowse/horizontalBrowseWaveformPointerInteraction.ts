import { watch, type Ref } from 'vue'
import { HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveform.constants'
import type {
  HorizontalBrowseDetailZoomChangePayload,
  HorizontalBrowseDragSessionEndPayload
} from './horizontalBrowseRawWaveformDetailTypes'

type DragPresentationStartResult = {
  viewportStartSec: number | null
}

type DragPresentationEndResult = {
  requiresRender: boolean
}

type PointerInteractionOptions = {
  wrapRef: Ref<HTMLDivElement | null>
  dragging: Ref<boolean>
  previewStartSec: Ref<number>
  previewZoom: Ref<number>
  previewMaxZoom: Ref<number>
  direction: () => 'up' | 'down'
  hasSong: () => boolean
  resolvePreviewDurationSec: () => number
  resolveVisibleDurationSec: () => number
  resolvePreviewAnchorSec: () => number
  resolveWaveformCurrentSeconds: () => number
  clampPreviewStart: (seconds: number) => number
  beginDragCanvasPresentation: () => DragPresentationStartResult
  updateDragCanvasPresentation: () => void
  endDragCanvasPresentation: (
    viewportStartSec?: number,
    linkedRelease?: boolean
  ) => DragPresentationEndResult
  clearDragReleaseHandoff: () => void
  beginDragReleaseHandoff: (anchorSec: number) => void
  scrubPreview: {
    start: (anchorSec: number) => void
    update: (anchorSec: number) => void
    reanchor?: (anchorSec: number) => void
    stop: (options?: { flushPending?: boolean }) => void
  }
  handlePreviewMouseDownForGridTargetSelect: (event: PointerEvent) => boolean
  emitToolbarState: () => void
  schedulePersistGridDefinition: () => void
  emitDragSessionStart: () => void
  emitDragSessionEnd: (payload: HorizontalBrowseDragSessionEndPayload) => void
  emitZoomChange: (payload: HorizontalBrowseDetailZoomChangePayload) => void
  linkedDragActive?: () => boolean
  linkedDragAnchorSec?: () => number | null
  linkedReleaseActive?: () => boolean
  resolvePlaybackActive: () => boolean
  resolveDragResumeOnRelease?: () => boolean
  resolveDragPlayback?: () => boolean | null | undefined
  maybeContinueWaveformSource: (anchorSec?: number) => void
  drawWaveformNow: (options?: { preferPreviewStart?: boolean; viewportOnly?: boolean }) => void
  scheduleDraw: (drawOptions?: { preferPreviewStart?: boolean; viewportOnly?: boolean }) => void
  zoomStepFactor: number
  minZoom: number
  clampNumber: (value: number, min: number, max: number) => number
}

export const createHorizontalBrowseWaveformPointerInteraction = (
  options: PointerInteractionOptions
) => {
  let dragStartClientX = 0
  let lastDragClientX = 0
  let dragStartSec = 0
  let activeDragPointerId: number | null = null
  let dragResumeOnRelease = false
  let linkedDragPresentationActive = false

  const finishLinkedDragPresentation = (committed = false) => {
    if (!linkedDragPresentationActive) return
    const finalAnchorSec = options.resolvePreviewAnchorSec()
    const finalPreviewStartSec = options.previewStartSec.value
    linkedDragPresentationActive = false
    if (committed) {
      options.beginDragReleaseHandoff(finalAnchorSec)
    } else {
      options.clearDragReleaseHandoff()
    }
    const dragRelease = options.endDragCanvasPresentation(finalPreviewStartSec, committed)
    options.maybeContinueWaveformSource(finalAnchorSec)
    // 正常联结松手会由共享 presentation commit 统一触发最终帧；这里抢先绘制会让被动轨
    // 比主动轨更早 promote 一张过渡帧，随后又被共享提交帧替换，形成可见的单轨闪动。
    if (dragRelease.requiresRender && !committed) {
      options.drawWaveformNow({ preferPreviewStart: true })
    }
  }

  if (options.linkedDragActive && options.linkedDragAnchorSec) {
    watch(
      () => {
        const rawAnchorSec = options.linkedDragAnchorSec?.()
        const anchorSec =
          typeof rawAnchorSec === 'number' && Number.isFinite(rawAnchorSec) ? rawAnchorSec : null
        return [Boolean(options.linkedDragActive?.()), anchorSec, options.hasSong()] as const
      },
      ([active, anchorSec, hasSong]) => {
        if (options.dragging.value) return
        if (!active || !hasSong || anchorSec === null) {
          const linkedRelease = options.linkedReleaseActive
            ? Boolean(options.linkedReleaseActive())
            : true
          finishLinkedDragPresentation(!active && hasSong && linkedRelease)
          return
        }
        const wrap = options.wrapRef.value
        const visibleDuration = options.resolveVisibleDurationSec()
        if (!wrap || !visibleDuration) return
        if (!linkedDragPresentationActive) {
          const dragPresentation = options.beginDragCanvasPresentation()
          linkedDragPresentationActive = true
          const visualStartSec = dragPresentation.viewportStartSec
          options.previewStartSec.value =
            visualStartSec !== null && Number.isFinite(visualStartSec)
              ? options.clampPreviewStart(visualStartSec)
              : options.previewStartSec.value
        }
        const nextPreviewStartSec = options.clampPreviewStart(
          anchorSec - visibleDuration * HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO
        )
        options.previewStartSec.value = nextPreviewStartSec
        options.updateDragCanvasPresentation()
      },
      { flush: 'post' }
    )
  }

  const reanchorActiveDrag = (anchorSec: number) => {
    if (!options.dragging.value || !Number.isFinite(anchorSec)) return false
    const visibleDuration = options.resolveVisibleDurationSec()
    if (!visibleDuration) return false
    const nextPreviewStartSec = options.clampPreviewStart(
      anchorSec - visibleDuration * HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO
    )
    dragStartClientX = lastDragClientX
    dragStartSec = nextPreviewStartSec
    options.previewStartSec.value = nextPreviewStartSec
    options.scrubPreview.reanchor?.(anchorSec)
    options.updateDragCanvasPresentation()
    return true
  }

  let capturedWrapEl: HTMLElement | null = null

  const handleLostPointerCapture = () => {
    stopDragging(false)
  }

  watch(
    () => options.hasSong(),
    (active) => {
      if (!active && options.dragging.value) {
        stopDragging(false)
      }
    },
    { flush: 'sync' }
  )

  const handleDragPointerMove = (event: PointerEvent) => {
    if (!options.dragging.value) return
    if (activeDragPointerId !== null && event.pointerId !== activeDragPointerId) return
    if (
      event.type === 'pointermove' &&
      event.pointerType === 'mouse' &&
      typeof event.buttons === 'number' &&
      (event.buttons & 1) === 0
    ) {
      stopDragging(true)
      return
    }
    if (event.pointerType === 'touch') {
      event.preventDefault()
    }
    lastDragClientX = event.clientX
    const wrap = options.wrapRef.value
    if (!wrap) return
    const visibleDuration = options.resolveVisibleDurationSec()
    if (!visibleDuration) return
    const deltaX = event.clientX - dragStartClientX
    const deltaSec = (deltaX / Math.max(1, wrap.clientWidth)) * visibleDuration
    options.previewStartSec.value = options.clampPreviewStart(dragStartSec - deltaSec)
    options.updateDragCanvasPresentation()
    options.scrubPreview.update(options.resolvePreviewAnchorSec())
  }

  const stopDragging = (commitPlayhead = false, refreshWaveform = true) => {
    if (!options.dragging.value) return
    const rawFinalAnchorSec = options.resolvePreviewAnchorSec()
    const committed = commitPlayhead && options.hasSong()
    const shouldBounceNegativeReleaseToStart =
      committed &&
      !(options.resolveDragPlayback?.() ?? dragResumeOnRelease) &&
      options.linkedDragActive?.() !== true &&
      rawFinalAnchorSec < 0
    if (shouldBounceNegativeReleaseToStart) {
      const visibleDuration = options.resolveVisibleDurationSec()
      options.previewStartSec.value = options.clampPreviewStart(
        -visibleDuration * HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO
      )
    }
    const finalAnchorSec = shouldBounceNegativeReleaseToStart ? 0 : rawFinalAnchorSec
    const finalPreviewStartSec = options.previewStartSec.value
    dragResumeOnRelease = false
    if (committed && refreshWaveform) {
      options.beginDragReleaseHandoff(finalAnchorSec)
    } else {
      options.clearDragReleaseHandoff()
    }
    const dragRelease = options.endDragCanvasPresentation(
      finalPreviewStartSec,
      committed && options.linkedDragActive?.() === true
    )
    const prevPointerId = activeDragPointerId
    const prevCapturedEl = capturedWrapEl
    capturedWrapEl = null
    options.dragging.value = false
    activeDragPointerId = null
    if (prevCapturedEl) {
      prevCapturedEl.removeEventListener('lostpointercapture', handleLostPointerCapture)
      if (prevPointerId !== null) {
        try {
          if (prevCapturedEl.hasPointerCapture?.(prevPointerId)) {
            prevCapturedEl.releasePointerCapture(prevPointerId)
          }
        } catch {}
      }
    }
    options.scrubPreview.stop({
      flushPending: committed && refreshWaveform && !shouldBounceNegativeReleaseToStart
    })
    window.removeEventListener('pointermove', handleDragPointerMove)
    window.removeEventListener('pointerup', handleWindowPointerUp)
    window.removeEventListener('pointercancel', handleWindowPointerCancel)
    window.removeEventListener('blur', handleWindowBlur)
    options.emitDragSessionEnd({
      anchorSec: finalAnchorSec,
      committed
    })
    if (refreshWaveform) {
      options.maybeContinueWaveformSource(finalAnchorSec)
      if (dragRelease.requiresRender && !committed) {
        options.drawWaveformNow({ preferPreviewStart: true })
      }
    }
  }

  const beginWaveformDrag = (event: PointerEvent) => {
    options.clearDragReleaseHandoff()
    finishLinkedDragPresentation()
    dragResumeOnRelease = Boolean(
      (options.resolveDragResumeOnRelease ?? options.resolvePlaybackActive)()
    )
    options.dragging.value = true
    activeDragPointerId = event.pointerId
    dragStartClientX = event.clientX
    lastDragClientX = event.clientX
    options.emitDragSessionStart()
    const dragPresentation = options.beginDragCanvasPresentation()
    const visualStartSec = dragPresentation.viewportStartSec
    dragStartSec =
      visualStartSec !== null && Number.isFinite(visualStartSec)
        ? options.clampPreviewStart(visualStartSec)
        : options.previewStartSec.value
    options.previewStartSec.value = dragStartSec
    options.scrubPreview.start(options.resolvePreviewAnchorSec())
    const wrap = options.wrapRef.value
    if (wrap) {
      try {
        wrap.setPointerCapture?.(event.pointerId)
        wrap.addEventListener('lostpointercapture', handleLostPointerCapture)
        capturedWrapEl = wrap
      } catch {}
    }
    window.addEventListener('pointermove', handleDragPointerMove, { passive: false })
    window.addEventListener('pointerup', handleWindowPointerUp, { passive: true })
    window.addEventListener('pointercancel', handleWindowPointerCancel, { passive: true })
    window.addEventListener('blur', handleWindowBlur)
  }

  const handleWindowBlur = () => stopDragging(false)

  const handleWindowPointerUp = (event: PointerEvent) => {
    if (activeDragPointerId !== null && event.pointerId !== activeDragPointerId) return
    handleDragPointerMove(event)
    stopDragging(true)
  }

  const handleWindowPointerCancel = (event: PointerEvent) => {
    if (activeDragPointerId !== null && event.pointerId !== activeDragPointerId) return
    stopDragging(false)
  }

  const handlePointerDown = (event: PointerEvent) => {
    const durationSec = options.resolvePreviewDurationSec()
    if (event.isPrimary === false || event.button !== 0 || options.dragging.value) return
    if (!options.hasSong() || !durationSec) return
    if (options.handlePreviewMouseDownForGridTargetSelect(event)) {
      options.emitToolbarState()
      options.schedulePersistGridDefinition()
      return
    }
    beginWaveformDrag(event)
    event.preventDefault()
  }

  const handleWheel = (event: WheelEvent) => {
    const wrap = options.wrapRef.value
    const duration = options.resolvePreviewDurationSec()
    if (!wrap || !duration || !options.hasSong() || options.dragging.value) return
    if (event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return

    event.preventDefault()
    const rect = wrap.getBoundingClientRect()
    const ratio =
      rect.width > 0 ? options.clampNumber((event.clientX - rect.left) / rect.width, 0, 1) : 0.5
    const playbackActive = options.resolvePlaybackActive()
    const beforeVisible = options.resolveVisibleDurationSec()
    const anchorRatio = playbackActive ? HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO : ratio
    const anchorSec = playbackActive
      ? options.resolveWaveformCurrentSeconds()
      : options.previewStartSec.value + beforeVisible * ratio
    const factor = event.deltaY < 0 ? options.zoomStepFactor : 1 / options.zoomStepFactor
    const nextZoom = options.clampNumber(
      options.previewZoom.value * factor,
      options.minZoom,
      options.previewMaxZoom.value
    )
    if (Math.abs(nextZoom - options.previewZoom.value) <= 0.000001) return

    options.previewZoom.value = nextZoom
    const nextVisible = options.resolveVisibleDurationSec()
    options.previewStartSec.value = options.clampPreviewStart(anchorSec - nextVisible * anchorRatio)
    options.emitZoomChange({
      value: options.previewZoom.value,
      anchorRatio,
      sourceDirection: options.direction(),
      anchorSec,
      viewportStartSec: options.previewStartSec.value,
      visibleDurationSec: nextVisible
    })
    options.maybeContinueWaveformSource(options.resolvePreviewAnchorSec())
    if (!playbackActive) {
      options.scheduleDraw({ preferPreviewStart: true, viewportOnly: true })
    }
  }

  return {
    stopDragging,
    reanchorActiveDrag,
    handlePointerDown,
    handleWheel
  }
}
