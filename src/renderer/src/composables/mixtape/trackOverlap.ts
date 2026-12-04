import type { TimelineTrackLayout } from './types'

export function resolveTrackOverlap(
  layout: TimelineTrackLayout[],
  trackId: string,
  time: number,
  durationOf: (item: TimelineTrackLayout) => number
) {
  const spans = layout.map((item) => ({
    item,
    start: item.startSec,
    end: item.startSec + durationOf(item)
  }))
  const active = spans.filter(({ start, end }) => time >= start && time < end)
  if (active.length < 2 || !active.some(({ item }) => item.track.id === trackId)) return null
  active.sort(
    (a, b) =>
      a.start - b.start ||
      a.item.track.mixOrder - b.item.track.mixOrder ||
      a.item.laneIndex - b.item.laneIndex
  )
  if (new Set(active.map((span) => span.item.laneIndex)).size < 2) return null
  let start = active[active.length - 1].start
  let end = Math.min(...active.map((span) => span.end))
  for (const span of spans) {
    if (span.end <= time) start = Math.max(start, span.end)
    if (span.start > time) end = Math.min(end, span.start)
  }
  return { items: active.map((span) => span.item), start, end }
}
