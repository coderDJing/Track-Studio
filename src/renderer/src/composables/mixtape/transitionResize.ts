import {
  moveFields,
  validAutomation,
  type AutomationChange,
  type MoveRow
} from '@shared/mixtapeTransitionMove'
import { roundSampleSec as round } from '@shared/mixtapeSampleClips'
import { splitEnvelopeAt } from './gainEnvelopeEditing'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import type { MixtapeGainPoint, MixtapeTrack } from './types'
import type { TransitionRange } from './transitionPresets'

type Clock = { start: number; duration: number; base: number; cuts?: MixtapeTrack['studioCuts'] }
const epsilon = 0.0002
const lerp = (x: number, a: number, b: number, c: number, d: number) =>
  b <= a ? c : c + ((x - a) * (d - c)) / (b - a)
const local = (span: TransitionRange, origin: number) => ({
  start: round(span.start - origin),
  end: round(span.end - origin)
})

// Preserve the position of events in the musical phrase, even across a tempo glide.
export function stretchOverlapBeats(
  old: TransitionRange,
  next: TransitionRange,
  clock: {
    beatAt: (sec: number) => number
    timeAt: (beat: number) => number
  }
) {
  const first = clock.beatAt(old.start),
    last = clock.beatAt(old.end)
  const begin = clock.beatAt(next.start),
    end = clock.beatAt(next.end)
  return (time: number) => clock.timeAt(lerp(clock.beatAt(time), first, last, begin, end))
}

// Keep other edits fixed. When an expanding edge sweeps over neighboring points,
// fit those points between the edge and the next stationary control.
function makeWarp(
  old: TransitionRange,
  next: TransitionRange,
  duration: number,
  newDuration: number,
  times: number[],
  inside: (time: number) => number
) {
  const left = times.reduce(
    (best, t) => (t < Math.min(old.start, next.start) - epsilon ? Math.max(t, best) : best),
    0
  )
  const right = times.reduce(
    (best, t) => (t > Math.max(old.end, next.end) + epsilon ? Math.min(t, best) : best),
    duration
  )
  const newRight = right === duration ? newDuration : right
  return (time: number) => {
    if (time >= old.start - epsilon && time <= old.end + epsilon) return inside(time)
    if (time <= left || time >= right)
      return Math.abs(time - duration) < epsilon ? newDuration : time
    return time < old.start
      ? lerp(time, left, old.start, left, next.start)
      : lerp(time, old.end, right, next.end, newRight)
  }
}

// Repeated audio shares source automation. Every occurrence must agree on its new source time.
export function resizeTrackAutomation(
  track: MixtapeTrack,
  from: Clock,
  to: Clock,
  oldOverlap: TransitionRange,
  newOverlap: TransitionRange,
  stretch = (t: number) =>
    lerp(t, oldOverlap.start, oldOverlap.end, newOverlap.start, newOverlap.end)
): AutomationChange[] | null {
  const old = local(oldOverlap, from.start),
    next = local(newOverlap, to.start)
  const loops = track.loopSegments ?? track.loopSegment
  const previousSections = buildMixtapeTrackLoopSections(from.base, loops, from.cuts)
  const newSections = buildMixtapeTrackLoopSections(to.base, loops, to.cuts)
  const changes: AutomationChange[] = []
  for (const field of moveFields) {
    const raw = track[field]
    if (!raw?.length) continue
    const before: MoveRow[] = raw.map((p) => ({ ...p }))
    if (before.every((p) => 'gain' in p && 'gain' in before[0] && p.gain === before[0].gain))
      continue
    let rows = before.map((p) => ({ ...p }))
    const sourceClock = field.endsWith('Envelope') || field === 'volumeMuteSegments'
    const occurrences = (sec: number) =>
      previousSections.filter(
        (s) => sec >= s.baseStartSec - epsilon && sec <= s.baseEndSec + epsilon
      )
    const times: number[] = []
    for (const row of rows) {
      const keys =
        'sec' in row
          ? [row.sec]
          : [row.startSec, row.endSec, ...(row.cutSec === undefined ? [] : [row.cutSec])]
      for (const t of keys) {
        if (sourceClock)
          for (const s of occurrences(t)) times.push(t + s.displayStartSec - s.baseStartSec)
        else times.push(t)
      }
    }
    const warp = makeWarp(
      old,
      next,
      from.duration,
      to.duration,
      times,
      (t) => stretch(t + from.start) - to.start
    )
    if (field.endsWith('Envelope')) {
      let points = rows as MixtapeGainPoint[]
      for (const t of [old.start, old.end]) {
        for (const s of previousSections) {
          if (t <= s.displayStartSec + epsilon || t >= s.displayEndSec - epsilon) continue
          const sec = round(t - s.displayStartSec + s.baseStartSec)
          const next = points.findIndex((point) => point.sec >= sec)
          if (
            next > 0 &&
            Math.min(sec - points[next - 1].sec, points[next].sec - sec) >= epsilon &&
            points[next - 1].gain !== points[next].gain
          ) {
            points = splitEnvelopeAt(points, sec)
            points[next].gain = Number(points[next].gain.toFixed(6))
          }
        }
      }
      rows = points
    }
    function convert(sec: number) {
      if (!sourceClock) return round(warp(sec))
      const positions = occurrences(sec).map((s) => {
        const display = warp(sec + s.displayStartSec - s.baseStartSec)
        const match = newSections.find((n) => n.key === s.key)
        if (
          !match ||
          display < match.displayStartSec - epsilon ||
          display > match.displayEndSec + epsilon
        )
          return NaN
        return round(display - match.displayStartSec + match.baseStartSec)
      })
      // Older projects can retain a final source anchor past the current tempo-adjusted duration.
      if (!positions.length && sec > from.base) return round(to.base + sec - from.base)
      // Automation inside a splice stays attached to the hidden source audio.
      if (!positions.length && from.base === to.base) return sec
      const first = positions[0]
      return positions.every((t) => Math.abs(t - first) < epsilon) ? first : NaN
    }
    const after = rows.map((p) =>
      'sec' in p
        ? { ...p, sec: convert(p.sec) }
        : {
            ...p,
            startSec: convert(p.startSec),
            endSec: convert(p.endSec),
            ...(p.cutSec === undefined ? {} : { cutSec: convert(p.cutSec) })
          }
    )
    const first = after[0],
      last = after.at(-1)!,
      oldLast = before.at(-1)!
    if ('sec' in first && 'sec' in before[0] && before[0].sec === 0 && first.sec > epsilon)
      after.unshift({ ...first, sec: 0 })
    if (
      'sec' in last &&
      'sec' in oldLast &&
      Math.abs(oldLast.sec - from.base) < epsilon &&
      last.sec < to.base - epsilon
    )
      after.push({ ...last, sec: round(to.base) })
    if (!validAutomation(field, after)) return null
    if (JSON.stringify(before) !== JSON.stringify(after))
      changes.push({ id: track.id, field, before, after })
  }
  return changes
}
