import { VST_POINTS, type VstPoint, type VstRange } from '@shared/mixtapeVst'
import { vstStep } from './studioVstCurve'

export type VstSelection = { first: number; last: number }
const epsilon = 1e-7
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export function selectVstPoints(points: VstPoint[], from: number, to: number) {
  const left = Math.min(from, to) - epsilon,
    right = Math.max(from, to) + epsilon
  const first = points.findIndex(([t]) => t >= left)
  if (first < 0 || points[first][0] > right) return
  let last = first
  while (last + 1 < points.length && points[last + 1][0] <= right) last++
  return { first, last }
}

function replace(points: VstPoint[], left: number, right: number, insert: VstPoint[]) {
  const before = points.filter(([t]) => t < left - epsilon)
  const after = points.filter(([t]) => t > right + epsilon)
  return {
    points: [...before, ...insert, ...after],
    selection: { first: before.length, last: before.length + insert.length - 1 }
  }
}

// Always use the pointer-down snapshot. Moving back restores points that were
// crossed earlier in this gesture. One offset keeps the motion's shape intact.
export function moveVstPoints(
  points: VstPoint[],
  selection: VstSelection,
  dx: number,
  dy: number,
  duration: number,
  steps: number
) {
  const { first, last } = selection
  const group = points.slice(first, last + 1)
  const start = points[first][0],
    end = points[last][0]
  const delta =
    start === 0 && first === last
      ? 0
      : clamp(dx, -start, Math.max(0, Math.min(86400, duration) - end))
  const values = group.map(([, y]) => y)
  const gain = clamp(dy, -Math.min(...values), 1 - Math.max(...values))
  const shifted = group.map(([t, v]): VstPoint => [
    clamp(t + delta, 0, 86400),
    gain === 0 ? v : vstStep(v + gain, steps)
  ])
  if (!delta)
    return { points: [...points.slice(0, first), ...shifted, ...points.slice(last + 1)], selection }
  return replace(points, Math.min(start, start + delta), Math.max(end, end + delta), shifted)
}

// Only replace the destination interval. Translate short phrases as a unit,
// compressing time only if the destination block is shorter than the phrase.
export function pasteVstPoints(
  points: VstPoint[],
  copy: VstPoint[],
  at: number,
  range: VstRange,
  steps: number
) {
  const end = Math.min(86400, range.end)
  if (!copy.length || end <= range.start) return
  const width = copy[copy.length - 1][0] - copy[0][0]
  const scale = width ? Math.min(1, (end - range.start) / width) : 1
  const left = clamp(at, range.start, Math.max(range.start, end - width * scale))
  const placed = copy.map(([t, v]): VstPoint => [
    Math.min(end, left + (t - copy[0][0]) * scale),
    vstStep(v, steps)
  ])
  const next = replace(points, left, placed[placed.length - 1][0], placed)
  if (
    next.points.length > VST_POINTS ||
    next.points.some(([t], i) => i > 0 && t <= next.points[i - 1][0])
  )
    return
  return next
}

// The three racks share the project window, without affecting the OS clipboard.
const clips = new WeakMap<object, VstPoint[]>()
export function vstPointClipboard(owner: object) {
  return {
    read: () => clips.get(owner),
    write(points: VstPoint[]) {
      clips.set(
        owner,
        points.map(([t, y]) => [t, y])
      )
    }
  }
}
