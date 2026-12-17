import { harmonyDistance, type HarmonyMode } from './mixtapeHarmony'
import { incomingPitchAdjustment, orderPitchChoices, planOrderPitches } from './mixtapeOrderPitch'
import { searchSetOrder, EXACT_SET_ORDER_LIMIT } from './setAutoOrderSearch'
import {
  readOrderTrack,
  compareOrderPair,
  type SetAutoOrderMode,
  type SetAutoOrderSong
} from './setAutoOrder'

export type OrderSong = SetAutoOrderSong & {
  id: string
  sourceBpm?: number
  positionLockIds?: string[]
}
export function groupMixtapeSongs<T>(
  songs: T[],
  protectedSpans: { first: number; last: number }[]
) {
  const ends = songs.map((_, i) => i)
  for (const { first, last } of protectedSpans) ends[first] = Math.max(ends[first], last)
  // Include intervening tracks when locks cross, so a third track cannot split a protected mix.
  const groups: T[][] = []
  for (let begin = 0; begin < songs.length;) {
    let end = ends[begin]
    for (let i = begin + 1; i <= end; i++) end = Math.max(end, ends[i])
    groups.push(songs.slice(begin, end + 1))
    begin = end + 1
  }
  return groups
}

// Accept only permutations of complete groups, including the original order within each group.
export function resolveManualGroupOrder(groups: { id: string }[][], ids: readonly string[]) {
  const starts = new Map(groups.map((group, index) => [group[0].id, index]))
  const sequence: number[] = []
  const used = new Set<number>()
  for (let i = 0; i < ids.length;) {
    const index = starts.get(ids[i])
    if (index === undefined || used.has(index)) return null
    const group = groups[index]
    if (!group.every((song, offset) => song.id === ids[i + offset])) return null
    used.add(index)
    sequence.push(index)
    i += group.length
  }
  return sequence.length === groups.length ? sequence : null
}

export function moveMixtapeGroup(
  rows: readonly { id: string; group: string }[],
  from: string,
  to: string
) {
  const first = rows.findIndex((r) => r.group === from),
    target = rows.findIndex((r) => r.group === to)
  if (first < 0 || target < 0 || first === target) return null
  const moving = rows.filter((r) => r.group === from)
  const rest = rows.filter((r) => r.group !== from)
  const remainingGroups = rest.map((row) => row.group)
  const index = target < first ? remainingGroups.indexOf(to) : remainingGroups.lastIndexOf(to) + 1
  rest.splice(index, 0, ...moving)
  return rest.map((r) => r.id)
}

// Library drops can select part of a linked transition or land between its two tracks.
export function expandMixtapeGroupDrop(
  rows: readonly { id: string; group: string }[],
  requested: readonly string[],
  movingIds: readonly string[]
) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const selected = new Set(movingIds)
  if (
    !selected.size ||
    movingIds.some((id) => !byId.has(id)) ||
    requested.length !== rows.length ||
    new Set(requested).size !== rows.length ||
    requested.some((id) => !byId.has(id))
  )
    return null
  const movingGroups = new Set(movingIds.map((id) => byId.get(id)!.group))
  const moves = (row: { group: string }) => movingGroups.has(row.group)
  const moving = rows.filter(moves)
  const rest = rows.filter((row) => !moves(row))
  const first = requested.findIndex((id) => selected.has(id))
  let at = requested.slice(0, first).filter((id) => !moves(byId.get(id)!)).length
  const targetGroup = rest[at]?.group
  if (at > 0 && targetGroup && rest[at - 1].group === targetGroup) {
    const down =
      rows.findIndex((row) => selected.has(row.id)) <
      rows.findIndex((row) => row.group === targetGroup)
    at = down
      ? rest.map((row) => row.group).lastIndexOf(targetGroup) + 1
      : rest.findIndex((row) => row.group === targetGroup)
  }
  rest.splice(at, 0, ...moving)
  return rest.map((row) => row.id)
}

export const tempoDirections = ['free', 'ascending', 'descending'] as const
export const energyArcs = ['auto', 'peak', 'wave'] as const
export type MixtapeEnergyArc = (typeof energyArcs)[number]
export type MixtapeOrderOptions = {
  tempoDirection?: (typeof tempoDirections)[number]
  energyArc?: MixtapeEnergyArc
  harmony?: HarmonyMode
  allowPitch: boolean
  keepFirst: boolean
  keepLast: boolean
  keyPriority: number
  energyWeight: number
}

export const defaultMixtapeOrderOptions: Readonly<MixtapeOrderOptions> = {
  tempoDirection: 'free',
  energyArc: 'auto',
  harmony: 'fuzzy',
  allowPitch: false,
  keepFirst: true,
  keepLast: false,
  keyPriority: 0.5,
  energyWeight: 0.5
}

export function resolveEnergyArcPositionRatio(
  slot: number,
  count: number,
  arc: MixtapeEnergyArc = 'auto',
  mode: SetAutoOrderMode = 'steady'
): number | null {
  if (count <= 1) return null
  const u = Math.max(0, Math.min(1, slot / (count - 1)))
  const effectiveArc = arc !== 'auto' ? arc : mode === 'peak' || mode === 'wave' ? mode : 'auto'
  if (effectiveArc === 'peak') {
    return Math.max(0, Math.min(1, 0.18 + 0.82 * Math.sin(Math.PI * u ** 1.15)))
  }
  if (effectiveArc === 'wave') {
    const wave = Math.sin(2.5 * Math.PI * u)
    return Math.max(0, Math.min(1, 0.15 + 0.45 * u + 0.4 * wave * wave))
  }
  if (mode === 'steady') return null
  return mode === 'lower' ? 1 - u : u
}

// The BPM half of the slider has ten stops. Leave balanced and key-led mixes unconstrained.
export function orderBpmTolerance(keyPriority: number) {
  return keyPriority < 0.5 ? 1 + Math.round(keyPriority * 20) : undefined
}

export function orderTempoJoin(
  before: number | undefined,
  after: number | undefined,
  options: MixtapeOrderOptions
) {
  if (
    !before ||
    !after ||
    !Number.isFinite(before) ||
    !Number.isFinite(after) ||
    before < 0 ||
    after < 0
  )
    return
  const delta = Math.round((after - before) * 100) / 100
  const tolerance = orderBpmTolerance(options.keyPriority)
  const excess = tolerance === undefined ? 0 : Math.max(0, Math.abs(delta) - tolerance)
  const reversed =
    options.tempoDirection === 'ascending'
      ? delta < 0
      : options.tempoDirection === 'descending' && delta > 0
  // Keep all tracks even if a locked join makes the requested direction or gap impossible.
  // Prefer one unavoidable reversal at a pinned endpoint to several small wrong-way steps.
  const cost = Math.round(1500 * excess + (reversed ? 60000 + 500 * Math.abs(delta) : 0))
  return { delta, excess, reversed, cost }
}

export function orderMixtapeGroups<T extends OrderSong>(
  groups: T[][],
  mode: SetAutoOrderMode,
  options = defaultMixtapeOrderOptions
) {
  const heads = groups.map((g) => readOrderTrack(g[0])),
    tails = groups.map((g) => readOrderTrack(g[g.length - 1]))
  const count = groups.length,
    original = groups.map((_, i) => i)
  const targets = new Map<number, number[]>()
  for (const song of groups.flat()) {
    const t = readOrderTrack(song)
    if (t.version === undefined || t.energy === undefined) continue
    const scale = targets.get(t.version)
    if (scale) scale.push(t.energy)
    else targets.set(t.version, [t.energy])
  }
  for (const scale of targets.values()) scale.sort((a, b) => a - b)
  const arc: MixtapeEnergyArc = options.energyArc ?? 'auto'
  const position = (i: number, slot: number) => {
    const t = heads[i],
      scale = t.version !== undefined && targets.get(t.version)
    const ratio = resolveEnergyArcPositionRatio(slot, count, arc, mode)
    return ratio !== null && scale && scale.length > 1 && t.energy !== undefined
      ? Math.round(
          (2000 *
            options.energyWeight *
            Math.abs(t.energy - scale[Math.round((scale.length - 1) * ratio)])) /
            14
        )
      : 0
  }
  const choices =
    options.allowPitch && options.keyPriority > 0 ? groups.map(orderPitchChoices) : null
  const starts = groups.map((g) => g[0].sourceBpm ?? g[0].bpm)
  const ends = groups.map((g) => g[g.length - 1].sourceBpm ?? g[g.length - 1].bpm)
  const cache = new Map<number, number>()
  const baseEdge = (a: number, b: number) => {
    const pair = compareOrderPair(tails[a], heads[b], options.keyPriority, options.energyWeight)
    const left = tails[a].key,
      right = heads[b].key
    const moodAdjustment =
      options.harmony === 'mood'
        ? Math.round(
            2000 *
              options.keyPriority *
              (harmonyDistance(left, right, 'mood') - harmonyDistance(left, right))
          )
        : 0
    const tempo = orderTempoJoin(ends[a], starts[b], options)
    return (
      pair.base +
      (tempo?.cost ?? 0) +
      moodAdjustment +
      Math.round(pair.variation * 2 * options.energyWeight)
    )
  }
  const edge = (a: number, b: number) => {
    const k = a * count + b,
      hit = cache.get(k)
    if (hit !== undefined) return hit
    const score =
      baseEdge(a, b) +
      (choices
        ? incomingPitchAdjustment(choices[a][0], choices[b], options.keyPriority, options.harmony)
        : 0)
    if (cache.size >= 180000) cache.clear()
    cache.set(k, score)
    return score
  }
  const pitches = (sequence: number[]) =>
    choices
      ? planOrderPitches(choices, sequence, options.keyPriority, options.harmony)
      : { deltas: new Map<number, number>(), adjustment: 0 }
  const cost = (sequence: number[]) =>
    sequence.reduce(
      (sum, group, i) => sum + position(group, i) + (i ? baseEdge(sequence[i - 1], group) : 0),
      0
    ) + pitches(sequence).adjustment
  if (count <= 1) return { groups, order: original, original, cost, pitches }

  // The shared SET search fixes node zero. With a free opener, use a silent
  // start node so every group can compete for first place in the same search.
  const offset = options.keepFirst ? 0 : 1
  const last = count - 1
  const searchCount = count + offset - Number(options.keepLast)
  const costs = {
    edge: (a: number, b: number) => (a < offset ? 0 : edge(a - offset, b - offset)),
    position: (node: number, slot: number) => {
      const group = node - offset
      const lastFree = options.keepLast && slot === searchCount - 1
      return position(group, slot - offset) + (lastFree ? edge(group, last) : 0)
    }
  }
  const nodes = Array.from({ length: searchCount }, (_, i) => i)
  const seeds =
    searchCount > EXACT_SET_ORDER_LIMIT
      ? [
          nodes,
          [
            0,
            ...nodes
              .slice(1)
              .sort(
                (a, b) =>
                  (options.tempoDirection === 'descending' ? -1 : 1) *
                  ((heads[a - offset].logBpm ?? 0) - (heads[b - offset].logBpm ?? 0))
              )
          ]
        ]
      : []
  const order = searchSetOrder(searchCount, costs, seeds)
    .slice(offset)
    .map((node) => node - offset)
  if (options.keepLast) order.push(last)
  return {
    groups,
    order: choices && cost(original) <= cost(order) ? original : order,
    original,
    cost,
    pitches
  }
}
