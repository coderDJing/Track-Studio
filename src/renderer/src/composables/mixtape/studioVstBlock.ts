import { type VstRange, type VstLane, type VstPoint, vstValue } from '@shared/mixtapeVst'
import { thinVstMotion } from './studioVstCurve'

export type VstEdge = 'start' | 'move' | 'end'
export type VstBlockEdit = { range: VstRange; lanes: VstLane[] }
export const blockLength = (r: VstRange) => r.end - r.start
export function fitVstBlock(at: number, width: number, length: number) {
  const size = Math.min(length, width)
  const start = Math.max(0, Math.min(at, length - size))
  return { start, end: Math.min(length, start + size) }
}

export function editVstRange(r: VstRange, edge: VstEdge, delta: number, length: number): VstRange {
  const min = Math.min(0.05, blockLength(r))
  if (edge === 'move') return fitVstBlock(r.start + delta, blockLength(r), length)
  if (edge === 'start')
    return { start: Math.max(0, Math.min(r.start + delta, r.end - min)), end: r.end }
  return { start: r.start, end: Math.min(length, Math.max(r.end + delta, r.start + min)) }
}

// Keep all parameters on a common time axis. When the transformed curve
// meets the track boundary, interpolate a guard there instead of piling points up.
export function warpVstLanes(
  lanes: VstLane[],
  before: VstRange,
  after: VstRange,
  length: number
): VstLane[] {
  const scale = blockLength(after) / blockLength(before)
  const left = before.start - after.start / scale
  const right = before.start + (length - after.start) / scale
  const map = (t: number) => after.start + (t - before.start) * scale
  return lanes.map(({ id, points }) => {
    if (points.length < 2) return { id, points }
    const out: VstPoint[] = []
    if (map(points[0][0]) <= 0) out.push([0, vstValue(points, left)])
    for (const [t, value] of points) {
      const time = map(t)
      if (time > 0 && time < length && time > (out.at(-1)?.[0] ?? -1)) out.push([time, value])
    }
    if (map(points[points.length - 1][0]) >= length) out.push([length, vstValue(points, right)])
    return { id, points: thinVstMotion(out) }
  })
}
