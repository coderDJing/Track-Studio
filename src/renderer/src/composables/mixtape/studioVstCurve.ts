import { VST_POINTS, vstValue, type VstPoint } from '@shared/mixtapeVst'
// Sample both lanes at their breakpoints, within the current automation view.
export function vstTrajectory(x: VstPoint[], y: VstPoint[], view: { left: number; width: number }) {
  if (!x.length || !y.length || (x.length < 2 && y.length < 2)) return ''
  const end = view.left + view.width
  const times = new Set<number>([view.left, end])
  for (const lane of [x, y]) {
    for (const [t] of lane) if (t > view.left && t < end) times.add(t)
  }
  const step = Math.ceil(times.size / 320)
  return [...times]
    .sort((a, b) => a - b)
    .filter((t, i) => t === end || i % step === 0)
    .map(
      (t) =>
        Math.round(vstValue(x, t) * 10000) / 100 +
        ',' +
        Math.round((1 - vstValue(y, t)) * 10000) / 100
    )
    .join(' ')
}

export function vstViewport(duration: number, start: number, span: number) {
  const width = Math.min(duration, Math.max(0.25, span))
  const left = Math.max(0, Math.min(duration - width, start))
  return { left, width }
}

export function vstStep(value: number, steps: number) {
  const v = Math.max(0, Math.min(1, value))
  return steps > 0 ? Math.round(v * steps) / steps : Number(v.toFixed(5))
}

export function vstWrite(points: VstPoint[], at: number, value: number, from?: number): VstPoint[] {
  const time = Math.max(0, Number(at.toFixed(5)))
  const base = points.filter(([t], i) => i !== from && Math.abs(t - time) > 0.00001)
  if (base.length >= VST_POINTS) return points
  const next: VstPoint = [time, value]
  const i = base.findIndex((p) => p[0] > time)
  base.splice(i < 0 ? base.length : i, 0, next)
  return base
}
// Each touch replaces its own interval, retaining the previous curve between gestures.
export function vstTouch(base: VstPoint[], motion: VstPoint[], duration: number): VstPoint[] {
  if (!motion.length) return base
  const left = Number((motion[0][0] - 0.01).toFixed(5))
  const right = Number((motion[motion.length - 1][0] + 0.01).toFixed(5))
  const next = base.filter((p) => p[0] < left)
  if (left >= 0) next.push([left, vstValue(base, left)])
  next.push(...motion)
  if (right <= duration) next.push([right, vstValue(base, right)])
  next.push(...base.filter((p) => p[0] > right))
  return thinVstMotion(next)
}

export function thinVstMotion(points: VstPoint[]) {
  while (points.length > VST_POINTS) {
    let smallest = Infinity,
      drop = 1
    for (let i = 1; i < points.length - 1; i++) {
      const [a, b, c] = [points[i - 1], points[i], points[i + 1]]
      const area = Math.abs((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]))
      if (area < smallest) {
        smallest = area
        drop = i
      }
    }
    points.splice(drop, 1)
  }
  return points
}
