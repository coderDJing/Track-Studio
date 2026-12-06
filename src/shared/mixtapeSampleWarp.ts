// Seconds on the editable sample waveform and in the original audio file.
export type SampleWarpPoint = { local: number; source: number }

export function readSampleWarp(value: unknown, duration: number): SampleWarpPoint[] | undefined {
  if (!Array.isArray(value) || value.length < 2) return
  let local = -1,
    source = -1
  const points: SampleWarpPoint[] = []
  for (const point of value) {
    if (
      !point ||
      !Number.isFinite(point.local) ||
      !Number.isFinite(point.source) ||
      point.local <= local ||
      point.source <= source
    )
      return
    if (points.length) {
      const rate = (point.source - source) / (point.local - local)
      if (rate < 0.2499 || rate > 4.0001) return
    } else if (point.local !== 0 || point.source !== 0) return
    local = point.local
    source = point.source
    points.push({ local, source })
  }
  return Math.abs(local - duration) < 0.00011 ? points : undefined
}

export function sampleWarpAt(
  points: readonly SampleWarpPoint[],
  sec: number,
  axis: 'local' | 'source'
) {
  let lo = 0,
    hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (points[mid][axis] <= sec) lo = mid
    else hi = mid
  }
  const a = points[lo],
    b = points[hi]
  const f = Math.max(0, Math.min(1, (sec - a[axis]) / (b[axis] - a[axis])))
  const rate = (b.source - a.source) / (b.local - a.local)
  return {
    local: a.local + f * (b.local - a.local),
    source: a.source + f * (b.source - a.source),
    rate
  }
}
