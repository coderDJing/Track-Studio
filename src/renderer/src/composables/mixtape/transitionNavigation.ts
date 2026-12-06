import { transitionBeatClock } from './timelineBeatNavigation'
import type { MixtapeTrack, TimelineTrackLayout } from './types'

type Transition = { start: number; end: number; preview: number }

export function buildTransitionStops(
  layout: TimelineTrackLayout[],
  durationOf: (track: MixtapeTrack) => number,
  sourceDurationOf: (track: MixtapeTrack) => number
): Transition[] {
  const clips = layout
    .map((item) => ({ ...item, end: item.startSec + durationOf(item.track) }))
    .filter((item) => item.end > item.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.laneIndex - b.laneIndex)
  const timelineStart = Math.min(0, clips[0]?.startSec ?? 0)
  const stops = new Map<number, Transition>()
  for (const [i, outgoing] of clips.entries()) {
    for (let j = i + 1; j < clips.length; j++) {
      const incoming = clips[j]
      const start = incoming.startSec
      if (start >= outgoing.end) break
      if (incoming.laneIndex === outgoing.laneIndex) continue
      const end = Math.min(outgoing.end, incoming.end)
      const existing = stops.get(start)
      if (existing) {
        existing.end = Math.max(existing.end, end)
        continue
      }
      const timeAtBeat = transitionBeatClock(outgoing, start, sourceDurationOf)
      const preview = timeAtBeat(-4)
      stops.set(start, { start, end, preview: Math.max(timelineStart, preview) })
    }
  }
  return [...stops.values()].sort((a, b) => a.start - b.start)
}

export function adjacentTransitions(
  stops: Transition[],
  time: number,
  selectedStart: number | null
) {
  const current = stops.findIndex(
    (stop, i) =>
      stop.start === selectedStart &&
      time >= stop.preview &&
      time < stop.end &&
      (i + 1 === stops.length || time < stops[i + 1].start)
  )
  if (current >= 0) return { previous: stops[current - 1], next: stops[current + 1] }
  const next = stops.findIndex((stop) => stop.start >= time)
  return { previous: stops[(next < 0 ? stops.length : next) - 1], next: stops[next] }
}
