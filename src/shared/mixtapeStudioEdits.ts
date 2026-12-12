import { rhythmFields } from './mixtapeRhythmFx'
import { stemRangeFields } from './mixtapeVocalOnly'
import { validAutomation, type MoveRow } from './mixtapeTransitionMove'
import type { TrackCut } from './mixtapeTrackCuts'

export const spliceRangeFields = [
  ...rhythmFields,
  ...stemRangeFields,
  'echoOuts',
  'filterOuts'
] as const
type RangeField = (typeof spliceRangeFields)[number]
type RangeRow = Exclude<MoveRow, { sec: number }>
export type StudioLoop = { startSec: number; endSec: number; repeatCount: number }
export type CutState = {
  blocks?: import('./mixtapeStudioTransitionFx').StudioTrackBlock[]
  loops?: StudioLoop[]
  cuts: TrackCut[]
  mixOutSec: number | null
  ranges: Partial<Record<RangeField, RangeRow[]>>
}
export function cutRangeChanges(
  track: Partial<Record<RangeField, RangeRow[]>>,
  start: number,
  end: number
) {
  const before: CutState['ranges'] = {},
    after: CutState['ranges'] = {}
  const move = (s: number) => Number((s <= start ? s : Math.max(start, s - end + start)).toFixed(4))
  for (const field of spliceRangeFields) {
    const old = track[field]
    if (!old?.some((r) => r.endSec > start)) continue
    before[field] = old
    after[field] = old.flatMap((r) => {
      const next = { ...r, startSec: move(r.startSec), endSec: move(r.endSec) }
      if (r.cutSec !== undefined) next.cutSec = move(r.cutSec)
      if (r.beatSec !== undefined) next.beatSec = Math.min(next.startSec, r.beatSec)
      return validAutomation(field, [next]) ? [next] : []
    })
  }
  return { before, after }
}
// A duplicate adds one pass after the last existing copy. Move subsequent
// effects with their material and copy complete effect blocks within the selection.
export function repeatRangeChanges(
  track: Partial<Record<RangeField, RangeRow[]>>,
  start: number,
  end: number,
  insert: number,
  duplicate = true
) {
  const before: CutState['ranges'] = {},
    after: CutState['ranges'] = {}
  function shift(row: RangeRow, delta: number) {
    const move = (t: number) => Number((t + delta).toFixed(4))
    const next = { ...row, startSec: move(row.startSec), endSec: move(row.endSec) }
    if (row.cutSec !== undefined) next.cutSec = move(row.cutSec)
    return next
  }
  for (const field of spliceRangeFields) {
    const old = track[field]
    if (!old?.length) continue
    const next = old.map((row) => {
      if (row.startSec >= insert) return shift(row, end - start)
      if (row.endSec <= insert) return row
      const moved = shift(row, end - start)
      moved.startSec = row.startSec
      if (row.cutSec !== undefined && row.cutSec <= insert) moved.cutSec = row.cutSec
      return moved
    })
    for (const row of old) {
      if (duplicate && row.startSec >= start && row.endSec <= end)
        next.push(shift(row, insert - start))
    }
    next.sort((a, b) => a.startSec - b.startSec)
    if (!validAutomation(field, next)) return
    if (next.length !== old.length || next.some((row, i) => row !== old[i])) {
      before[field] = old
      after[field] = next
    }
  }
  return { before, after }
}

export type LockEdit = { id: string; before: string[]; after: string[] }
export type StudioEdit =
  | { kind: 'locks'; rows: LockEdit[] }
  | { kind: 'cut'; id: string; before: CutState; after: CutState; positionLockIds: string[] }

export function reverseStudioEdit(edit: StudioEdit): StudioEdit {
  if (edit.kind === 'cut') return { ...edit, before: edit.after, after: edit.before }
  return {
    kind: 'locks',
    rows: edit.rows.map((r) => ({ id: r.id, before: r.after, after: r.before }))
  }
}

export function planStudioLocks(
  pairs: readonly (readonly [string, string])[],
  members: readonly { id: string; positionLockIds?: string[] }[],
  lock: boolean
): LockEdit[] {
  const states = new Map(
    members.map((t) => [
      t.id,
      { id: t.id, before: [...(t.positionLockIds ?? [])], after: [...(t.positionLockIds ?? [])] }
    ])
  )
  for (const [first, second] of pairs) {
    const a = states.get(first),
      b = states.get(second)
    if (!a || !b || first === second) continue
    const shared = a.after.filter((id) => b.after.includes(id))
    if (Boolean(shared.length) === lock) continue
    if (lock) {
      const token = crypto.randomUUID()
      a.after.push(token)
      b.after.push(token)
    } else {
      a.after = a.after.filter((id) => !shared.includes(id))
      b.after = b.after.filter((id) => !shared.includes(id))
    }
  }
  return [...states.values()].filter((r) => JSON.stringify(r.before) !== JSON.stringify(r.after))
}
