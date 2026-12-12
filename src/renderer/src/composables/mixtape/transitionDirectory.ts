import { arrangementKey } from '@shared/mixtapeTrackPitch'
import type { ExitEffect } from '@shared/mixtapeEchoOut'
import { isHarmonicMixCompatible, normalizeCamelotKey } from '@shared/keyDisplay'
import type { MixtapeTrack, TimelineTrackLayout } from './types'

export function listTransitionRanges(
  layout: TimelineTrackLayout[],
  durationOf: (track: MixtapeTrack) => number
) {
  const boundaries = new Map<number, { enter: TimelineTrackLayout[]; exit: string[] }>()
  function at(time: number) {
    const found = boundaries.get(time)
    if (found) return found
    const value = { enter: [] as TimelineTrackLayout[], exit: [] as string[] }
    boundaries.set(time, value)
    return value
  }
  for (const item of layout) {
    const track =
      item.track.startSec === item.startSec
        ? item.track
        : { ...item.track, startSec: item.startSec }
    const end = item.startSec + durationOf(track)
    if (!Number.isFinite(end) || !(end > item.startSec)) continue
    at(item.startSec).enter.push(item)
    at(end).exit.push(item.track.id)
  }
  const times = [...boundaries.keys()].sort((a, b) => a - b)
  const active = new Map<string, TimelineTrackLayout>()
  const rows = []
  for (const [i, start] of times.entries()) {
    const { enter, exit } = boundaries.get(start)!
    for (const id of exit) active.delete(id)
    for (const item of enter) active.set(item.track.id, item)
    if (active.size < 2 || new Set([...active.values()].map((item) => item.laneIndex)).size < 2)
      continue
    const items = [...active.values()].sort(
      (a, b) =>
        a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder || a.laneIndex - b.laneIndex
    )
    const end = times[i + 1]
    const keys = items.map(({ track }) => normalizeCamelotKey(arrangementKey(track)))
    const bpms = items.map(
      ({ track }) => track.originalBpm || track.gridBaseBpm || track.bpm || null
    )
    const compatible =
      keys.length === 2 && keys.every(Boolean) ? isHarmonicMixCompatible(keys[0], keys[1]) : null
    rows.push({ start, end, items, keys, bpms, compatible })
  }
  return rows
}
export type TransitionDirectoryRow = ReturnType<typeof listTransitionRanges>[number]

/** A link belongs to the actual entrance of the next song instance, including a three-deck entrance. */
export function indexTrackEntrances(rows: TransitionDirectoryRow[]) {
  const entrances = new Map<string, TransitionDirectoryRow>()
  for (const row of rows) {
    for (const { track, startSec } of row.items.slice(1)) {
      if (startSec === row.start) entrances.set(track.id, row)
    }
  }
  return entrances
}

// The rows are in timeline order and no two intervals overlap.
export function transitionAtTime(rows: TransitionDirectoryRow[], sec: number) {
  let lo = 0
  let hi = rows.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (rows[mid].start <= sec) lo = mid + 1
    else hi = mid
  }
  const row = rows[lo - 1]
  return row && sec < row.end ? row : null
}

// Only a track's actual start is an entrance. An overlap can split again when a third song ends.
export function indexOrderEntrances(
  rows: TransitionDirectoryRow[],
  beatAt: (sec: number) => number,
  locks: readonly { first: string; second: string }[]
) {
  const partners = new Map<string, Set<string>>()
  for (const { first, second } of locks) {
    for (const [a, b] of [
      [first, second],
      [second, first]
    ]) {
      const set = partners.get(a) ?? new Set<string>()
      set.add(b)
      partners.set(a, set)
    }
  }
  const entrances = new Map<string, OrderEntrance>()
  for (const range of rows) {
    if (range.end - range.start <= 0.001) continue
    const ids = range.items.map((i) => i.track.id)
    const names = range.items.map((i) => i.track.title)
    const beats = beatAt(range.end) - beatAt(range.start)
    const effects = new Set<ExitEffect | 'filter'>()
    for (const item of range.items) {
      if (item.startSec >= range.start) continue
      const inside = (sec: number) =>
        item.startSec + sec >= range.start && item.startSec + sec < range.end
      for (const effect of item.track.echoOuts ?? [])
        if (inside(effect.startSec)) effects.add(effect.kind ?? 'echo')
      for (const effect of item.track.filterOuts ?? [])
        if (inside(effect.startSec) || inside(effect.cutSec)) effects.add('filter')
    }
    for (const [index, item] of range.items.entries()) {
      if (index === 0 || item.startSec !== range.start) continue
      entrances.set(item.track.id, {
        previous: range.items[index - 1].track,
        range,
        ids,
        names,
        beats,
        effects: [...effects],
        locked: ids.some((id) => partners.get(item.track.id)?.has(id))
      })
    }
  }
  return entrances
}

export type OrderEntrance = {
  previous: MixtapeTrack
  range: TransitionDirectoryRow
  ids: string[]
  names: string[]
  beats: number
  effects: (ExitEffect | 'filter')[]
  locked: boolean
}
