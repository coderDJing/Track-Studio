import {
  TIMELINE_SIDE_PADDING_PX,
  PRE_RENDER_RANGE_BUFFER
} from '@renderer/composables/mixtape/constants'

const clampNumber = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

const resolveRoundedTimelineOffsetPx = (sec: number, pxPerSec: number) => {
  const safeSec = Number.isFinite(Number(sec)) ? Number(sec) : 0
  const safePxPerSec = Math.max(0, Number(pxPerSec) || 0)
  return Math.round(safeSec * safePxPerSec)
}

export const resolveRoundedTimelineAbsolutePx = (sec: number, pxPerSec: number) =>
  TIMELINE_SIDE_PADDING_PX + resolveRoundedTimelineOffsetPx(sec, pxPerSec)

export const resolveRoundedTrackLocalPx = (params: {
  trackStartSec: number
  localSec: number
  pxPerSec: number
}) => {
  const trackStartSec = Number.isFinite(Number(params.trackStartSec))
    ? Number(params.trackStartSec)
    : 0
  const localSec = Math.max(0, Number(params.localSec) || 0)
  const pxPerSec = Math.max(0, Number(params.pxPerSec) || 0)
  return clampNumber(
    resolveRoundedTimelineOffsetPx(trackStartSec + localSec, pxPerSec) -
      resolveRoundedTimelineOffsetPx(trackStartSec, pxPerSec),
    0,
    Number.POSITIVE_INFINITY
  )
}

export function projectPreRenderRange(
  width: number,
  scrollLeft: number,
  totalWidth: number,
  currentPx: number,
  targetPx: number
) {
  const safeTotal = Math.max(0, Math.floor(totalWidth))
  if (!width || !Number.isFinite(width)) {
    return { start: 0, end: safeTotal }
  }
  const buffer = Math.round(width * PRE_RENDER_RANGE_BUFFER)
  const scale = currentPx > 0 ? targetPx / currentPx : 1
  const start = Math.max(0, Math.floor((scrollLeft - buffer) * scale))
  const end = Math.max(start, Math.ceil((scrollLeft + width + buffer) * scale))
  return { start, end: Math.min(Math.ceil(safeTotal), end) }
}
