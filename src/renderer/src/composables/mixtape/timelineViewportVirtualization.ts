export const TIMELINE_OVERLAY_OVERSCAN_PX = 480

export function isTimelineSpanInViewport(
  startX: number,
  width: number,
  scrollLeft: number,
  viewportWidth: number,
  overscanPx = TIMELINE_OVERLAY_OVERSCAN_PX
): boolean {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return true
  if (!Number.isFinite(startX) || !Number.isFinite(width)) return true
  const margin = Math.max(0, Number.isFinite(overscanPx) ? overscanPx : 0)
  const safeWidth = Math.max(0, width)
  const left = scrollLeft - margin
  const right = scrollLeft + viewportWidth + margin
  return startX < right && startX + safeWidth > left
}

export function shouldMountTrackOverlays(params: {
  trackId: string
  startX: number
  width: number
  scrollLeft: number
  viewportWidth: number
  overscanPx?: number
  keepMountedTrackIds?: ReadonlySet<string>
}): boolean {
  if (params.keepMountedTrackIds?.has(params.trackId)) return true
  return isTimelineSpanInViewport(
    params.startX,
    params.width,
    params.scrollLeft,
    params.viewportWidth,
    params.overscanPx
  )
}
