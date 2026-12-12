import { isRhythmField } from '@shared/mixtapeRhythmFx'
import {
  commonMoveFields,
  eqMoveFields,
  stemMoveFields,
  type AutomationChange,
  type MoveRow,
  type MoveField
} from '@shared/mixtapeTransitionMove'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import type { MixtapeTrack } from './types'
type Source = {
  track: MixtapeTrack
  startSec: number
  duration: number
  baseDuration: number
  cuts?: MixtapeTrack['studioCuts']
}
type Span = { start: number; end: number }
const eps = 0.0002
const round = (n: number) => Number(n.toFixed(4))

// Track envelopes live on the original song, effects on the arranged song (including repeats).
export function planTransitionMove(pair: Span, tracks: Source[], stem: boolean) {
  let min = -Infinity,
    max = Infinity,
    first = Infinity,
    last = -Infinity
  const edits: Array<(delta: number) => AutomationChange> = []
  for (const { track, startSec, duration, baseDuration, cuts } of tracks) {
    const sections = buildMixtapeTrackLoopSections(
      baseDuration,
      track.loopSegments ?? track.loopSegment,
      cuts
    )
    const fields: MoveField[] = [...commonMoveFields, ...(stem ? stemMoveFields : eqMoveFields)]
    for (const field of fields) {
      const raw = track[field]
      if (!raw?.length) continue
      const before: MoveRow[] = raw.map((p) => ({ ...p }))
      const base = field.endsWith('Envelope') || field === 'volumeMuteSegments'
      const limit = base ? baseDuration : duration
      const indices = new Map<number, Set<string>>()
      function select(i: number, key: string, sec: number, lo: number, hi: number) {
        const occurrences = base
          ? sections.filter((s) => sec >= s.baseStartSec - eps && sec <= s.baseEndSec + eps)
          : []
        const times = base
          ? occurrences.map((s) => startSec + sec + s.displayStartSec - s.baseStartSec)
          : [startSec + sec]
        const inside = times.filter((t) => t >= pair.start - eps && t <= pair.end + eps)
        if (!inside.length) return
        if (inside.length !== times.length) {
          min = max = 0
        }
        if (base && sections.length > 1) {
          for (const s of occurrences) {
            lo = Math.max(lo, s.baseStartSec)
            hi = Math.min(hi, s.baseEndSec)
          }
        }
        for (const t of inside) {
          first = Math.min(first, t)
          last = Math.max(last, t)
          min = Math.max(min, pair.start - t, lo - sec)
          max = Math.min(max, pair.end - t, hi - sec)
        }
        if (!indices.has(i)) indices.set(i, new Set())
        indices.get(i)!.add(key)
      }
      for (let i = 0; i < before.length; i++) {
        const p = before[i]
        if ('sec' in p) {
          const prev = before[i - 1],
            next = before[i + 1]
          // Flat padding at the start/end of a song is not a transition event.
          if (
            (!prev || ('gain' in prev && prev.gain === p.gain)) &&
            (!next || ('gain' in next && next.gain === p.gain))
          )
            continue
          select(i, 'sec', p.sec, 0, limit)
        } else {
          if (
            isRhythmField(field) ||
            p.startSec !== 0 ||
            field === 'filterOuts' ||
            field === 'echoOuts'
          )
            select(i, 'startSec', p.startSec, p.beatSec ?? 0, limit)
          if (p.cutSec !== undefined) select(i, 'cutSec', p.cutSec, 0, limit)
          if (isRhythmField(field) || Math.abs(p.endSec - limit) > eps)
            select(i, 'endSec', p.endSec, 0, limit)
        }
      }
      if (!indices.size) continue
      // Limit moves at adjacent stationary control points/ranges. Equal-time steps move together.
      const coordinates: Array<{ i: number; key: string; t: number }> = []
      before.forEach((p, i) => {
        if ('sec' in p) coordinates.push({ i, key: 'sec', t: p.sec })
        else {
          coordinates.push({ i, key: 'startSec', t: p.startSec })
          if (p.cutSec !== undefined) coordinates.push({ i, key: 'cutSec', t: p.cutSec })
          coordinates.push({ i, key: 'endSec', t: p.endSec })
        }
      })
      for (let j = 1; j < coordinates.length; j++) {
        const a = coordinates[j - 1],
          b = coordinates[j]
        const left = indices.get(a.i)?.has(a.key),
          right = indices.get(b.i)?.has(b.key)
        if (!!left === !!right) continue
        const padding = b.i === a.i && b.key === 'endSec' && a.key === 'cutSec' ? 0 : eps
        if (left) max = Math.min(max, b.t - a.t - padding)
        else min = Math.max(min, a.t - b.t + padding)
      }
      edits.push((delta) => {
        const after = before.map((p, i) => {
          const next = { ...p }
          for (const key of indices.get(i) ?? []) {
            if (key === 'sec' && 'sec' in next) next.sec = round(next.sec + delta)
            else if ('startSec' in next) {
              if (key === 'startSec' || key === 'endSec') next[key] = round(next[key] + delta)
              if (key === 'cutSec' && next.cutSec !== undefined)
                next.cutSec = round(next.cutSec + delta)
            }
          }
          return next
        })
        const a = after[0],
          b = after[after.length - 1],
          originalLast = before[before.length - 1]
        if ('sec' in a && a.sec > eps && 'sec' in before[0] && before[0].sec === 0)
          after.unshift({ ...a, sec: 0 })
        if (
          'sec' in b &&
          b.sec < limit - eps &&
          'sec' in originalLast &&
          Math.abs(originalLast.sec - limit) < eps
        )
          after.push({ ...b, sec: round(limit) })
        return { id: track.id, field, before, after }
      })
    }
  }
  if (!edits.length) return null
  return {
    first,
    last,
    min: Math.min(0, min),
    max: Math.max(0, max),
    changes: (delta: number) => edits.map((fn) => fn(delta))
  }
}
