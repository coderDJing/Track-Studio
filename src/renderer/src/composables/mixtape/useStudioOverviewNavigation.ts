import { nextTick, onBeforeUnmount } from 'vue'
import type { useMixtape } from '../useMixtape'
import { TIMELINE_END_EXTENSION_PX, TIMELINE_SIDE_PADDING_PX } from './constants'
import { zoomToTimelineRange } from './timelineRangeZoom'

export function useStudioOverviewNavigation(mix: ReturnType<typeof useMixtape>) {
  type Drag = {
    id: number
    startX: number
    startY: number
    zoom: number
    anchorSec: number
    screenX: number
    offset: number
    axis: 'pan' | 'zoom' | null
  }
  let drag: Drag | null = null
  let frame = 0

  function begin(event: PointerEvent) {
    const stage = mix.overviewRef.value
    const viewport = mix.timelineScrollRef.value?.osInstance()?.elements().viewport
    const duration = mix.timelineDurationSec.value
    if (!event.isPrimary || event.button !== 0 || !stage || !viewport || !duration) return
    const rect = stage.getBoundingClientRect()
    if (!rect.width) return
    const x = event.clientX - rect.left
    const scale = mix.resolveSampleTimelineScale()
    const layoutWidth = duration * scale + TIMELINE_SIDE_PADDING_PX * 2 + TIMELINE_END_EXTENSION_PX
    const pos = (x / rect.width) * layoutWidth
    const windowLeft = parseFloat(mix.overviewViewportStyle.value.left)
    const width = parseFloat(mix.overviewViewportStyle.value.width)
    const inside = x >= windowLeft && x <= windowLeft + width
    drag = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      zoom: mix.renderZoomLevel.value,
      anchorSec: Math.max(0, Math.min(duration, (pos - TIMELINE_SIDE_PADDING_PX) / scale)),
      screenX: inside
        ? Math.min(viewport.clientWidth, Math.max(0, pos - viewport.scrollLeft))
        : viewport.clientWidth / 2,
      offset: inside ? x - windowLeft : width / 2,
      axis: null
    }
    mix.suspendFollowPlayhead()
    stage.focus({ preventScroll: true })
    stage.setPointerCapture(event.pointerId)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', cancel)
    mix.isOverviewDragging.value = true
    event.preventDefault()
  }

  async function zoomAt(value: number, sec: number, screenX: number) {
    const viewport = mix.timelineScrollRef.value?.osInstance()?.elements().viewport
    if (!viewport) return
    mix.setZoomValue(value)
    mix.applyRenderZoomImmediate()
    mix.updateTimelineWidth(false)
    await nextTick()
    if (!viewport.isConnected) return
    viewport.scrollLeft =
      TIMELINE_SIDE_PADDING_PX + sec * mix.resolveSampleTimelineScale() - screenX
    mix.timelineScrollLeft.value = viewport.scrollLeft
  }

  function apply(current: Drag, x: number, y: number) {
    if (current.axis === 'zoom') {
      void zoomAt(
        current.zoom * 2 ** ((y - current.startY) / 80),
        current.anchorSec,
        current.screenX
      )
      return
    }
    const stage = mix.overviewRef.value
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    const travel = rect.width - parseFloat(mix.overviewViewportStyle.value.width)
    if (travel > 0.5) mix.scrollTimelineToRatio((x - rect.left - current.offset) / travel)
  }

  function move(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    const dx = Math.abs(event.clientX - drag.startX)
    const dy = Math.abs(event.clientY - drag.startY)
    if (!drag.axis && Math.max(dx, dy) < 4) return
    drag.axis ??= dx >= dy ? 'pan' : 'zoom'
    cancelAnimationFrame(frame)
    const current = drag
    frame = requestAnimationFrame(() => apply(current, event.clientX, event.clientY))
  }

  function cancel() {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    window.removeEventListener('blur', cancel)
    cancelAnimationFrame(frame)
    drag = null
    mix.isOverviewDragging.value = false
  }
  function end(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    const current = drag
    cancel()
    if (event.type !== 'pointerup') return
    if (!current.axis && mix.timelineContentWidth.value <= mix.timelineViewportWidth.value) {
      const half = mix.timelineDurationSec.value / 8
      void zoomToTimelineRange(mix, current.anchorSec - half, current.anchorSec + half, 1)
    } else apply(current, event.clientX, event.clientY)
  }
  function zoomAtCenter(direction: number) {
    const x = mix.timelineViewportWidth.value / 2
    const sec =
      (mix.timelineScrollLeft.value + x - TIMELINE_SIDE_PADDING_PX) /
      mix.resolveSampleTimelineScale()
    mix.suspendFollowPlayhead()
    void zoomAt(mix.renderZoomLevel.value * 2 ** (direction / 2), sec, x)
  }
  onBeforeUnmount(cancel)
  return { begin, zoomAtCenter }
}
