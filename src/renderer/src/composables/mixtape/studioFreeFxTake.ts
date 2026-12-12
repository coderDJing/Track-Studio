import type { StudioFxRange, StudioFxPoint } from '@shared/mixtapeStudioTransitionFx'
import { STUDIO_FX_MAX_POINTS } from '@shared/mixtapeStudioTransitionFx'
import { thinFilterCurve } from './studioDeckFilter'
import { insertFxEdge } from './studioFilterMotion'

// Retain short neutral ramps at the edges, independent of how much of the track remains.
export function freeFxRamp(beats: number) {
  return Math.min(0.02, 0.04 / beats)
}

export function cropFreeFxTake(
  settings: StudioFxRange,
  source: StudioFxPoint[],
  first: number,
  last: number,
  beats: number,
  toTrack: (position: number) => number
): StudioFxRange {
  const margin = freeFxRamp(beats)
  const start = Math.max(0, first - margin)
  const end = Math.min(1, last + margin)
  const list = source.map((p) => ({ ...p }))
  const q = list.some((p) => p.q !== undefined)
  insertFxEdge(list, start, q)
  insertFxEdge(list, end, q)
  const curve = list
    .filter((p) => p.at >= start && p.at <= end)
    .map((p) => ({
      ...p,
      at: (p.at - start) / (end - start)
    }))
  while (curve.length > STUDIO_FX_MAX_POINTS) thinFilterCurve(curve)
  return { ...settings, start: toTrack(start), end: toTrack(end), curve }
}
