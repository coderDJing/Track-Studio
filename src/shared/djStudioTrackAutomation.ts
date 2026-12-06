import type { DjStudioCurve } from './mixtapeDjStudio'
import type { SampleVolumePoint } from './mixtapeSampleVolume'
import { curvePointsInClip } from './djStudioTransitionCurves'

export type AutomationWindow = { start: number; end: number; points: SampleVolumePoint[] }

// Equal-time points describe a step. Keep both sides on the editable envelope's 0.1 ms grid.
const edge = 0.0002

function valueAt(points: readonly DjStudioCurve[], beat: number) {
  let l = 0
  let r = points.length
  while (l < r) {
    const mid = (l + r) >>> 1
    if (points[mid].time <= beat) l = mid + 1
    else r = mid
  }
  if (!l) return points[0].value
  const a = points[l - 1],
    b = points[l]
  return b ? a.value + (b.value - a.value) * ((beat - a.time) / (b.time - a.time)) : a.value
}

// Each contiguous piece maps the original song's beats to its own project clock.
export function trackAutomationPoints(
  points: readonly DjStudioCurve[],
  volume: boolean,
  startBeat: number,
  endBeat: number,
  clockBeats: readonly number[],
  seconds: (beat: number) => number
): SampleVolumePoint[] {
  if (!points.length) return []
  const beats = new Set([startBeat, endBeat])
  for (const b of clockBeats) if (b > startBeat && b < endBeat) beats.add(b)
  const steps = new Map<number, number>()
  for (let i = 0; i < points.length; i++) {
    const b = points[i].time
    if (b < startBeat || b > endBeat) continue
    beats.add(b)
    if (i && b === points[i - 1].time && !steps.has(b)) steps.set(b, points[i - 1].value)
  }
  const db = (value: number) =>
    Math.max(-36, Math.min(12, volume ? value : 20 * Math.log10(Math.max(value, 1e-6))))
  const result: SampleVolumePoint[] = []
  function put(sec: number, level: number) {
    const a = result.at(-2),
      b = result.at(-1)
    if (
      a &&
      b &&
      sec > a.sec &&
      Math.abs(b.db - (a.db + ((level - a.db) * (b.sec - a.sec)) / (sec - a.sec))) < 1e-7
    )
      result.pop()
    result.push({ sec, db: level })
  }
  // EQ is linear gain in the source, whereas the editable envelope interpolates in dB.
  function span(t0: number, v0: number, t1: number, v1: number, depth = 0) {
    const mid = (v0 + v1) / 2
    if (depth < 12 && t1 - t0 > 2 * edge && Math.abs(db(mid) - (db(v0) + db(v1)) / 2) > 0.065) {
      const t = (t0 + t1) / 2
      span(t0, v0, t, mid, depth + 1)
      span(t, mid, t1, v1, depth + 1)
    } else put(t1, db(v1))
  }
  let prev = startBeat
  let lastValue = valueAt(points, prev)
  put(seconds(prev), db(lastValue))
  for (const next of [...beats].sort((a, b) => a - b).slice(1)) {
    const t0 = seconds(prev),
      t1 = seconds(next)
    const value = valueAt(points, next),
      left = steps.get(next)
    if (left !== undefined && left !== value) {
      span(t0, lastValue, Math.max(t0, t1 - edge), left)
      put(t1, db(value))
    } else span(t0, lastValue, t1, value)
    prev = next
    lastValue = value
  }
  return result
}

export function clipAutomation(
  base: SampleVolumePoint[],
  windows: readonly AutomationWindow[],
  start: number,
  end: number,
  offset: number
) {
  const result: SampleVolumePoint[] = []
  let cursor = start
  const appendBase = (from: number, to: number) => {
    if (to < from) return
    if (base.length) result.push(...curvePointsInClip(base, from, to, offset + from - start))
    else if (windows.length) {
      result.push({ sec: offset + from - start, db: 0 }, { sec: offset + to - start, db: 0 })
    }
  }
  for (const window of windows) {
    const left = Math.max(start, window.start),
      right = Math.min(end, window.end)
    if (right < left) continue
    if (cursor < left) appendBase(cursor, left - edge)
    result.push(...curvePointsInClip(window.points, left, right, offset + left - start))
    cursor = right + edge
  }
  appendBase(cursor, end)
  return result
}
