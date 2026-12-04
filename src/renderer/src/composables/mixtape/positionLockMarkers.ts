import { listPositionLocks } from '@shared/mixtapePositionLocks'
import type { TimelineTrackLayout } from './types'

export type PositionLockMarker = {
  first: TimelineTrackLayout
  second: TimelineTrackLayout
  key: string
  locked: boolean
  stack: number
  width: number
  showLabel: boolean
  left: number
  lane: number
}

export function positionLockMarkers(layout: TimelineTrackLayout[]) {
  const sorted = [...layout].sort((a, b) => a.startX - b.startX || a.laneIndex - b.laneIndex)
  const byId = new Map(layout.map((item) => [item.track.id, item]))
  const markers = new Map<string, PositionLockMarker>()
  function add(first: TimelineTrackLayout, second: TimelineTrackLayout, locked: boolean) {
    const key = JSON.stringify([first.track.id, second.track.id].sort())
    if (markers.has(key)) return
    const start = Math.max(first.startX, second.startX)
    const end = Math.min(first.startX + first.width, second.startX + second.width)
    markers.set(key, {
      first,
      second,
      key,
      locked,
      lane: Math.min(first.laneIndex, second.laneIndex),
      stack: 0,
      width: Math.max(0, end - start),
      showLabel: end - start >= 132,
      left: start < end ? (start + end) / 2 : end
    })
  }
  // Keep the unlock control reachable even if a later arrangement edit removes the overlap.
  for (const link of listPositionLocks(layout.map((item) => item.track))) {
    add(byId.get(link.first)!, byId.get(link.second)!, true)
  }
  for (const [index, first] of sorted.entries()) {
    for (let j = index + 1; j < sorted.length; j++) {
      const second = sorted[j]
      if (second.startX >= first.startX + first.width) break
      if (first.laneIndex !== second.laneIndex && first.width > 0 && second.width > 0)
        add(first, second, false)
    }
  }
  // Several transitions in a four-lane project can have exactly the same midpoint.
  const ordered = [...markers.values()].sort(
    (a, b) => a.lane - b.lane || a.left - b.left || a.key.localeCompare(b.key)
  )
  const slotEnds: number[] = []
  let lane = -1
  for (const marker of ordered) {
    if (marker.lane !== lane) {
      lane = marker.lane
      slotEnds.length = 0
    }
    const halfWidth = marker.showLabel ? 58 : 15
    const available = slotEnds.findIndex((end) => end <= marker.left - halfWidth)
    marker.stack = available < 0 ? slotEnds.length : available
    slotEnds[marker.stack] = marker.left + halfWidth + 2
  }
  return ordered
}
