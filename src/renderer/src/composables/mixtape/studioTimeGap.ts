import { isTrackGap, normalizeTrackCuts, type TrackCut } from '@shared/mixtapeTrackCuts'
import { roundSampleSec as round } from '@shared/mixtapeSampleClips'
import type { MixtapeBpmPoint } from './types'

// Master tempo includes inserted silence. The source clock advances only during audio.
export function sourceClockWithoutGaps(
  points: MixtapeBpmPoint[],
  start: number,
  cuts?: TrackCut[]
) {
  if (!cuts?.some(isTrackGap) || points.length < 2) return points
  const gaps = cuts.filter(isTrackGap).sort((a, b) => b.gapAtSec - a.gapAtSec)
  for (const gap of gaps) {
    const at = round(start + gap.gapAtSec),
      end = round(at + gap.gapSec)
    const prior = points.filter((p) => p.sec <= at)
    const after = points
      .filter((p) => p.sec > end)
      .map((p) => ({ ...p, sec: round(p.sec - gap.gapSec) }))
    points = [...prior, ...after]
  }
  return points
}

export function trimTimeGaps(cuts: TrackCut[], start: number, end: number) {
  return cuts.flatMap((c) => {
    if (!isTrackGap(c) || c.gapAtSec + c.gapSec <= start) return [c]
    const removed = Math.max(0, Math.min(end, c.gapAtSec + c.gapSec) - Math.max(c.gapAtSec, start))
    const gapSec = round(c.gapSec - removed)
    return gapSec > 0
      ? [
          {
            ...c,
            gapSec,
            gapAtSec: round(Math.min(c.gapAtSec, Math.max(start, c.gapAtSec - (end - start))))
          }
        ]
      : []
  })
}

export function insertTimeGap(
  cuts: TrackCut[],
  at: number,
  duration: number,
  source: number,
  pass: number
) {
  let extended = false
  const moved = cuts.map((c) => {
    if (!isTrackGap(c)) return c
    if (!extended && c.gapAtSec <= at && c.gapAtSec + c.gapSec >= at) {
      extended = true
      return { ...c, gapSec: round(c.gapSec + duration) }
    }
    return c.gapAtSec > at ? { ...c, gapAtSec: round(c.gapAtSec + duration) } : c
  })
  if (!extended)
    moved.push({ startSec: source, endSec: source, pass, gapAtSec: at, gapSec: duration })
  return normalizeTrackCuts(moved)
}
