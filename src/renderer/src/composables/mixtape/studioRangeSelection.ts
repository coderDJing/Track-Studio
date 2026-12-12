import { GRID_BEAT_LINE_ZOOM, GRID_DOWNBEAT_LINE_ZOOM, TIMELINE_SIDE_PADDING_PX } from './constants'
import { roundSampleSec, STUDIO_SAMPLE_LANE_LIMIT } from '@shared/mixtapeSampleClips'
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
  if (zoom < GRID_DOWNBEAT_LINE_ZOOM) {
    const phrases = studioTrackPhrases(item.track, sourceDuration)
    if (phrases.length > 1)
      return phrases.flatMap((p) => [p.start, p.end]).map((n) => item.startSec + n)
  }
  return resolveBeats(item, duration, zoom < GRID_BEAT_LINE_ZOOM)
}

export function expandSingleSnap(first: number, current: number, delta: number, grid: number[]) {
  if (Math.abs(delta) < 4 || Math.abs(first - current) > 0.0001) return current
  const before = grid.filter((p) => p < first - 0.0001).at(-1)
  const after = grid.find((p) => p > first + 0.0001)
  return (delta > 0 ? (after ?? before) : (before ?? after)) ?? current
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
