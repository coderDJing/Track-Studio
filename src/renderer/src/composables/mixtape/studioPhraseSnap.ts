import { studioTrackPhrases } from './studioTrackPhrases'
import type { MixtapeTrack } from './types'

type Boundary = { offset: number; label: string }
export type PhraseGuide = { time: number; from: string; to: string }
type Timing = { id: string; startSec: number; endSec: number; laneIndex: number }
function boundaries(track: MixtapeTrack, duration: number, startSec: number): Boundary[] {
  return studioTrackPhrases({ ...track, startSec }, duration).map((p) => ({
    offset: p.start,
    label: p.label
  }))
}
// Fixed tracks keep their source mapping throughout the drag. The dragged track may
// change length as it moves onto a different part of the project's tempo curve.
export function createPhraseSnap(
  tracks: MixtapeTrack[],
  timings: Timing[],
  id: string,
  durationOf: (track: MixtapeTrack) => number
) {
  const moving = tracks.find((t) => t.id === id)
  if (!moving || !(moving.studioPhrases ?? moving.studioSongStructure?.sections)?.length) return
  const duration = durationOf(moving)
  const byId = new Map(tracks.map((t) => [t.id, t]))
  const cached = new Map<string, Boundary[]>()
  return (start: number, lane: number, excluded: Set<string>, scale: number) => {
    const radius = Math.min(4, 11 / scale)
    const current = boundaries(moving, duration, start)
    let best: { target: Boundary; index: number; distance: number } | undefined
    const extent = current.at(-1)?.offset ?? 0
    for (const timing of timings) {
      if (
        timing.id === id ||
        excluded.has(timing.id) ||
        timing.laneIndex === lane ||
        timing.endSec < start - radius ||
        timing.startSec > start + extent + radius
      )
        continue
      const track = byId.get(timing.id)
      if (!track || !(track.studioPhrases ?? track.studioSongStructure?.sections)?.length) continue
      let fixed = cached.get(track.id)
      if (!fixed) {
        fixed = boundaries(track, durationOf(track), timing.startSec).map((b) => ({
          ...b,
          offset: b.offset + timing.startSec
        }))
        cached.set(track.id, fixed)
      }
      for (const target of fixed)
        for (const [index, b] of current.entries()) {
          const distance = Math.abs(target.offset - start - b.offset)
          if (distance <= radius && (!best || distance < best.distance))
            best = { target, index, distance }
        }
    }
    if (!best) return
    let next = start + best.target.offset - (start + current[best.index].offset)
    for (let i = 0; i < 6; i++) {
      if (next < 0 || Math.abs(next - start) > radius + 0.002) return
      const anchor = boundaries(moving, duration, next)[best.index]
      if (!anchor || anchor.label !== current[best.index].label) return
      const error = best.target.offset - next - anchor.offset
      if (Math.abs(error) < 0.001)
        return {
          start: next,
          guide: { time: best.target.offset, from: best.target.label, to: anchor.label }
        }
      next += error
    }
  }
}
