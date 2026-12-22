import {
  buildSetAutoOrder,
  compareOrderPair,
  orderKeyDistance,
  readOrderTrack,
  resolvePriorityWeights,
  resolveSetArcFractionRatio,
  type SetAutoOrderMode,
  type SetAutoOrderOptions,
  type SetAutoOrderSong
} from './setAutoOrder'
import { normalizeSetOrderBlocks, type SetOrderBlock } from './setOrderBlocks'
import type { OrderParsedTrack as Track } from './setAutoOrderPairMatrix'

export type SetBridgeOptions = SetAutoOrderOptions & {
  source: 'set' | 'curated'
  anchorIds: string[]
  preserveOrder: boolean
  limit: 1 | 2 | 3
  mode: SetAutoOrderMode
}

export type SetBridgeInput = {
  songs: SetAutoOrderSong[]
  blocks: SetOrderBlock[]
  candidates: SetAutoOrderSong[]
  options: SetBridgeOptions
}

export type SetBridgePlan = {
  orderedIds: string[]
  slots: { id: string; alternatives: string[] }[]
  unresolved: number
  issue?: 'unavailable' | 'locked' | 'noMatch'
}

type Unit = { ids: string[]; first: Track; last: Track }
type Cost = (left: Track, right: Track) => number
type Route = { via: Track[]; worst: number; sum: number }

function transitionCost(options: SetBridgeOptions, fraction: number, strict = false): Cost {
  const weights = resolvePriorityWeights(options.priority)
  const slope =
    options.mode === 'steady'
      ? 0
      : Math.sign(
          resolveSetArcFractionRatio(fraction + 0.04, options.mode) -
            resolveSetArcFractionRatio(fraction - 0.04, options.mode)
        )
  const harmony =
    options.harmonyMode && options.harmonyMode !== 'auto'
      ? options.harmonyMode
      : slope > 0
        ? 'mood'
        : 'fuzzy'
  return (left, right) => {
    const pair = compareOrderPair(left, right, weights.keyPriority, weights.energyWeight, harmony)
    if (strict && (pair.hintGap || orderKeyDistance(left.key, right.key, harmony) >= 3))
      return Infinity
    const change = left.version && left.version === right.version ? right.energy! - left.energy! : 0
    return pair.base / 1000 + (Math.max(0, -slope * change) * weights.energyWeight) / 12
  }
}

const hasAnalysis = (song: Track) => !!song.key || song.logBpm !== undefined

// A missing key or tempo must never make a bad transition appear smoother.
function comparable(left: Track, right: Track) {
  return (
    (!!left.key && !!right.key) ||
    (left.exitLogBpm !== undefined && right.entryLogBpm !== undefined)
  )
}

function eligible(song: Track, start?: Track, end?: Track) {
  if (start && !comparable(start, song)) return false
  if (end && !comparable(song, end)) return false
  if (start?.key && end?.key && !song.key) return false
  if (
    start?.exitLogBpm !== undefined &&
    end?.entryLogBpm !== undefined &&
    song.logBpm === undefined
  )
    return false
  return true
}

// Keep representatives for each Camelot key along the tempo ramp. The search cost
// then depends on the number of keys, not on a full library-sized pair matrix.
function shortlist(bank: Track[], start: Track, end: Track) {
  if (bank.length <= 144) return bank
  const groups = new Map<string, Track[]>()
  for (const track of bank) {
    const group = groups.get(track.key) ?? []
    group.push(track)
    groups.set(track.key, group)
  }
  const pool = new Set<Track>()
  for (const fraction of [0.25, 0.5, 0.75]) {
    const interpolate = (a?: number, b?: number) =>
      a !== undefined && b !== undefined ? a + (b - a) * fraction : (a ?? b)
    const bpm = interpolate(start.exitLogBpm, end.entryLogBpm)
    const energy =
      start.version && start.version === end.version
        ? interpolate(start.energy, end.energy)
        : undefined
    const distance = (track: Track) =>
      (bpm === undefined ? 0 : track.logBpm === undefined ? 2 : Math.abs(track.logBpm - bpm) * 24) +
      (energy === undefined
        ? 0
        : track.version === start.version
          ? Math.abs(track.energy! - energy) / 16
          : 1)
    for (const group of groups.values()) {
      group.sort((a, b) => distance(a) - distance(b))
      for (const track of group.slice(0, 3)) pool.add(track)
    }
  }
  return [...pool]
}

function findRoute(start: Track, end: Track, bank: Track[], limit: number, cost: Cost) {
  const direct = cost(start, end)
  const pool = shortlist(
    bank.filter((t) => eligible(t, start, end)),
    start,
    end
  )
  const initial: Route = { via: [], sum: 0, worst: 0 }
  let frontier = [initial]
  let best = initial
  let score = direct * 1.25
  for (let depth = 1; depth <= limit; depth++) {
    const next = new Map<string, Route>()
    for (const route of frontier) {
      const prev = route.via.at(-1) ?? start
      for (const track of pool) {
        if (route.via.includes(track)) continue
        const edge = cost(prev, track)
        const worst = Math.max(route.worst, edge)
        // Every join must improve on going straight there, including the last one.
        if (worst >= direct) continue
        const sum = route.sum + edge
        const old = next.get(track.id)
        if (old && old.worst + old.sum * 0.1 <= worst + sum * 0.1) continue
        const candidate = { via: [...route.via, track], worst, sum }
        next.set(track.id, candidate)
        const last = cost(track, end)
        const value = Math.max(worst, last) + (0.25 * (sum + last)) / (depth + 1) + depth * 0.32
        if (last < direct && value < score) {
          best = candidate
          score = value
        }
      }
    }
    frontier = [...next.values()]
    if (!frontier.length) break
  }
  return best.via
}

export function buildSetBridge({
  songs,
  blocks,
  candidates,
  options
}: SetBridgeInput): SetBridgePlan {
  const base = songs.map((s) => s.setItemId)
  const failed = (issue: SetBridgePlan['issue']): SetBridgePlan => ({
    orderedIds: base,
    slots: [],
    unresolved: 0,
    issue
  })
  const byId = new Map(songs.map((s) => [s.setItemId, s]))
  const parsed = new Map(songs.map((s) => [s.setItemId, readOrderTrack(s)]))
  const selected = new Set(options.anchorIds)
  const groups = normalizeSetOrderBlocks(base, blocks)
  const grouped = new Map(groups.map((g) => [g.itemIds[0], g.itemIds]))
  const units: Unit[] = []
  for (let i = 0; i < base.length;) {
    const ids = grouped.get(base[i]) ?? [base[i]]
    units.push({ ids, first: parsed.get(ids[0])!, last: parsed.get(ids.at(-1)!)! })
    i += ids.length
  }
  let anchors = units.filter((u) => u.ids.some((id) => selected.has(id)))
  if (
    !anchors.length ||
    anchors.some((u) => !hasAnalysis(u.first) || !hasAnalysis(u.last)) ||
    options.anchorIds.some((id) => !parsed.has(id) || !hasAnalysis(parsed.get(id)!))
  ) {
    return failed('unavailable')
  }
  const opener = options.keepFirst ? units[0] : undefined
  const closer = options.keepLast ? units.at(-1) : undefined
  const pinStart = anchors[0] === opener
  const pinEnd = anchors.at(-1) === closer
  if (anchors.length === 1 && selected.size > 1) return failed('locked')
  if (!options.preserveOrder && anchors.length > 1) {
    const anchorSongs = anchors.flatMap((unit) => unit.ids.map((id) => byId.get(id)!))
    const order = buildSetAutoOrder(anchorSongs, options.mode, groups, {
      ...options,
      keepFirst: pinStart,
      keepLast: pinEnd
    })
    const rank = new Map(order.map((id, i) => [id, i]))
    anchors = [...anchors].sort((a, b) => rank.get(a.first.id)! - rank.get(b.first.id)!)
  }
  const reserved = new Set([...anchors, opener, closer].flatMap((u) => u?.ids ?? []))
  for (const group of groups) for (const id of group.itemIds) reserved.add(id)
  const bank = candidates.map(readOrderTrack).filter((t) => !reserved.has(t.id) && hasAnalysis(t))
  const used = new Set<string>()
  const slots: SetBridgePlan['slots'] = []
  const joins: { track: Track; left?: Track; right?: Track; cost: Cost; ceiling: number }[] = []
  const run: string[] = []
  let unresolved = 0
  const add = (
    track: Track,
    left: Track | undefined,
    right: Track | undefined,
    cost: Cost,
    ceiling: number
  ) => {
    used.add(track.id)
    joins.push({ track, left, right, cost, ceiling })
    run.push(track.id)
  }
  if (anchors.length === 1) {
    const unit = anchors[0]
    const cost = transitionCost(options, units.indexOf(unit) / Math.max(1, units.length - 1), true)
    const neighbors = (left?: Track, right?: Track) =>
      bank
        .filter((t) => eligible(t, left, right))
        .map((track) => ({ track, score: left ? cost(left, track) : cost(track, right!) }))
        .filter((item) => item.score < 5)
        .sort((a, b) => a.score - b.score)
    const incoming = pinStart ? [] : neighbors(undefined, unit.first)
    const outgoing = pinEnd ? [] : neighbors(unit.last)
    // If both sides want the same song, use it where losing it would cost more.
    if (incoming[0] && incoming[0].track === outgoing[0]?.track) {
      const loss = (ranked: typeof incoming) => (ranked[1]?.score ?? 10) - ranked[0].score
      if (loss(incoming) < loss(outgoing)) incoming.shift()
      else outgoing.shift()
    }
    if (incoming[0]) add(incoming[0].track, undefined, unit.first, cost, 5)
    run.push(...unit.ids)
    if (outgoing[0]) add(outgoing[0].track, unit.last, undefined, cost, 5)
    if (!joins.length) return failed(pinStart && pinEnd ? 'locked' : 'noMatch')
  } else {
    run.push(...anchors[0].ids)
    for (let i = 1; i < anchors.length; i++) {
      const start = anchors[i - 1].last
      const end = anchors[i].first
      const fraction = (i - 0.5) / (anchors.length - 1)
      const cost = transitionCost(options, fraction)
      const direct = cost(start, end)
      const via = comparable(start, end)
        ? findRoute(
            start,
            end,
            bank.filter((t) => !used.has(t.id)),
            options.limit,
            cost
          )
        : []
      const strict = transitionCost(options, fraction, true)
      const chain = [start, ...via, end]
      if (
        chain.some(
          (item, j) =>
            j && (!comparable(chain[j - 1], item) || !Number.isFinite(strict(chain[j - 1], item)))
        )
      )
        unresolved++
      via.forEach((track, j) => add(track, via[j - 1] ?? start, via[j + 1] ?? end, cost, direct))
      run.push(...anchors[i].ids)
    }
    if (!joins.length && unresolved === anchors.length - 1) return failed('noMatch')
  }
  const inside = new Set(run)
  const rest = units.filter((u) => !inside.has(u.first.id))
  if (pinStart && pinEnd && rest.length) return failed('locked')
  // Preserve the other songs and the order of all existing blocks.
  const originalStart = units.indexOf(anchors[0])
  const preferred = units.slice(0, originalStart).filter((u) => !inside.has(u.first.id)).length
  let index = pinStart ? 0 : pinEnd ? rest.length : preferred
  if (!pinStart && !pinEnd && rest.length) {
    // Score the two outside joins as well, including the join a move would replace.
    const first = joins.find((j) => j.track.id === run[0])?.track ?? anchors[0].first
    const last = joins.find((j) => j.track.id === run.at(-1))?.track ?? anchors.at(-1)!.last
    let best = Infinity
    for (let i = opener ? 1 : 0; i <= rest.length - Number(!!closer); i++) {
      const left = rest[i - 1]?.last
      const right = rest[i]?.first
      const cost = transitionCost(options, i / rest.length)
      const entry = left ? cost(left, first) : 0
      const exit = right ? cost(last, right) : 0
      const previous = left && right ? cost(left, right) : 0
      const score = entry + exit - previous + Math.max(entry, exit) + Math.abs(i - preferred) * 0.1
      if (score < best) {
        best = score
        index = i
      }
    }
  }
  const orderedIds = [
    ...rest.slice(0, index).flatMap((u) => u.ids),
    ...run,
    ...rest.slice(index).flatMap((u) => u.ids)
  ]
  // Reserve disjoint choices so changing one slot never steals another bridge.
  const alternateTracks = new Map<string, Track[]>()
  for (const { track, left, right, cost, ceiling } of joins) {
    const previous = left ? [left, ...(alternateTracks.get(left.id) ?? [])] : []
    const score = (t: Track) =>
      Math.max(...previous.map((p) => cost(p, t)), right ? cost(t, right) : 0)
    const alternatives = bank
      .filter((t) => !used.has(t.id) && eligible(t, left, right))
      .map((t) => ({ track: t, score: score(t) }))
      .filter((t) => t.score < ceiling)
      .sort((a, b) => a.score - b.score)
      .slice(0, 2)
      .map((t) => t.track)
    alternateTracks.set(track.id, alternatives)
    for (const alternative of alternatives) used.add(alternative.id)
    slots.push({ id: track.id, alternatives: alternatives.map((t) => t.id) })
  }
  return { orderedIds, slots, unresolved }
}

export function replaceSetBridgeTrack(
  order: readonly string[],
  before: string,
  after: string,
  original = before
) {
  // Undo the previous swap first. Cycling through all options restores every row.
  return order.map((id) => {
    const restored = id === before ? original : id === original ? before : id
    return restored === original ? after : restored === after ? original : restored
  })
}
