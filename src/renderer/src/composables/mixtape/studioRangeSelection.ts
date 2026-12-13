import {
  GRID_BEAT_LINE_ZOOM,
  GRID_DOWNBEAT_LINE_ZOOM,
  studioGridDetail,
  TIMELINE_SIDE_PADDING_PX
} from './constants'
import {
  roundSampleSec,
  SAMPLE_MIN_LENGTH,
  STUDIO_SAMPLE_LANE_LIMIT
} from '@shared/mixtapeSampleClips'
import { studioTrackPhrases } from './studioTrackPhrases'
import { snapToMixtapeMasterBeat } from './timelineBeatNavigation'
import type { TimelineTrackLayout } from './types'

export function selectionGrid(
  item: TimelineTrackLayout,
  duration: number,
  zoom: number,
  sourceDuration: number,
  resolveBeats: (item: TimelineTrackLayout, duration: number, downbeatsOnly: boolean) => number[]
) {
  const detail = studioGridDetail(zoom)
  if (detail < GRID_DOWNBEAT_LINE_ZOOM) {
    const phrases = studioTrackPhrases(item.track, sourceDuration)
    if (phrases.length > 1)
      return phrases.flatMap((p) => [p.start, p.end]).map((n) => item.startSec + n)
  }
  return resolveBeats(item, duration, detail < GRID_BEAT_LINE_ZOOM)
}

export function expandSingleSnap(first: number, current: number, delta: number, grid: number[]) {
  if (Math.abs(delta) < 4 || Math.abs(first - current) > 0.0001) return current
  const before = grid.filter((p) => p < first - 0.0001).at(-1)
  const after = grid.find((p) => p > first + 0.0001)
  return (delta > 0 ? (after ?? before) : (before ?? after)) ?? current
}

// Keep the original pointer anchor even when the moving edge crosses it.
export function stepSelection(
  anchor: number,
  range: { start: number; end: number } | undefined,
  direction: -1 | 1,
  grid: number[]
) {
  const edge = !range ? anchor : range.start === anchor ? range.end : range.start
  let next: number | undefined
  for (const time of grid) {
    const point = roundSampleSec(time)
    if (!Number.isFinite(point) || direction * (point - edge) <= 0.00001) continue
    if (direction * (anchor - edge) > 0 && direction * (point - anchor) >= 0) continue
    if (Math.abs(point - anchor) < SAMPLE_MIN_LENGTH - 0.00001) continue
    if (next === undefined || direction * (point - next) < 0) next = point
  }
  if (next === undefined) return direction * (anchor - edge) > 0 ? undefined : range
  return { start: Math.min(anchor, next), end: Math.max(anchor, next) }
}

export function selectionToolbar(left: number, width: number, viewport: number) {
  const right = left + width
  const margin = 8
  const buttons = 3 * 26 + 3 * 3
  const freeAfter = viewport - right - 2 * margin
  const freeBefore = left - 2 * margin
  const beside = Math.max(freeAfter, freeBefore) >= buttons + 112
  const available = beside ? Math.max(freeAfter, freeBefore) : viewport - 2 * margin
  const selectWidth = Math.max(80, Math.min(186, Math.floor(available) - buttons))
  const total = selectWidth + buttons
  const center = (Math.max(0, left) + Math.min(right, viewport)) / 2
  const origin = beside
    ? freeAfter >= total
      ? right + margin
      : left - margin - total
    : Math.max(margin, Math.min(viewport - margin - total, center - total / 2))
  return { selectWidth, beside, offset: origin - left, visible: right > 0 && left < viewport }
}

export function rangeDropAt(event: PointerEvent, offset: number, duration: number, scale: number) {
  const timeline = (event.currentTarget as HTMLElement).closest<HTMLElement>(
    '#mixtape-timeline-content'
  )
  if (!timeline || !scale) return
  const bounds = timeline.getBoundingClientRect()
  const left = bounds.left + TIMELINE_SIDE_PADDING_PX
  const viewport = timeline.closest('.timeline-scroll')?.getBoundingClientRect() ?? bounds
  if (
    event.clientX < viewport.left ||
    event.clientX > viewport.right ||
    event.clientY < viewport.top ||
    event.clientY > viewport.bottom
  )
    return
  for (const lane of timeline.querySelectorAll<HTMLElement>('[data-sample-row]')) {
    const index = Number(lane.dataset.sampleRow)
    if (index >= STUDIO_SAMPLE_LANE_LIMIT) continue
    const rect = lane.getBoundingClientRect()
    if (event.clientY < rect.top || event.clientY > rect.bottom) continue
    const raw = (event.clientX - left) / scale - offset
    const startSec = roundSampleSec(
      Math.max(0, event.ctrlKey || event.metaKey ? raw : snapToMixtapeMasterBeat(raw))
    )
    const x = left + startSec * scale
    const start = Math.max(x, viewport.left)
    return {
      laneIndex: index,
      startSec,
      style: {
        left: start + 'px',
        top: rect.top + 2 + 'px',
        height: Math.max(2, rect.height - 4) + 'px',
        width: Math.max(2, Math.min(viewport.right, x + duration * scale) - start) + 'px'
      }
    }
  }
}

export type SelectionMusicalLength = {
  unit: 'bars' | 'beats'
  count: number
}

export function estimateSelectionMusicalLength(
  bpm: number | null | undefined,
  durationSec: number
): SelectionMusicalLength | null {
  const safeBpm = Number(bpm)
  if (
    !Number.isFinite(safeBpm) ||
    safeBpm <= 0 ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  )
    return null
  const beats = (durationSec * safeBpm) / 60
  if (beats < 0.25) return null
  const bars = beats / 4
  if (bars >= 0.95 && Math.abs(bars - Math.round(bars)) <= 0.08) {
    return { unit: 'bars', count: Math.round(bars) }
  }
  if (beats >= 0.9 && Math.abs(beats - Math.round(beats)) <= 0.12) {
    return { unit: 'beats', count: Math.round(beats) }
  }
  return { unit: 'beats', count: Number(beats.toFixed(1)) }
}
