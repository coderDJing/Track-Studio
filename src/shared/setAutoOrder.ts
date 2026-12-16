import { normalizeCamelotKey } from './keyDisplay'
import { harmonyDistance, harmonyMove, type HarmonyMode } from './mixtapeHarmony'
import { EXACT_SET_ORDER_LIMIT, searchSetOrder } from './setAutoOrderSearch'
import { normalizeSetOrderBlocks, searchUnitOrder, type SetOrderBlock } from './setOrderBlocks'
import { normalizeSongEnergyScore } from './songEnergy'
import type { SongEnergyAnalysisV5 } from './songEnergy'
import type { ISongInfo } from '../types/globals'

export type SetAutoOrderUndo = {
  previousIds: string[]
  orderedIds: string[]
}

export const SET_AUTO_ORDER_MODES = ['steady', 'raise', 'lower'] as const
export type SetAutoOrderMode = (typeof SET_AUTO_ORDER_MODES)[number]

export type SetAutoOrderView = {
  mode: SetAutoOrderMode
  rowKey: string
  rowOffset: number
  scrollTop: number
  scrollLeft: number
}

export function isSetAutoOrderView(view: unknown): view is SetAutoOrderView {
  if (!view || typeof view !== 'object') return false
  const v = view as Partial<SetAutoOrderView>
  return (
    v.mode !== undefined &&
    SET_AUTO_ORDER_MODES.includes(v.mode) &&
    typeof v.rowKey === 'string' &&
    Number.isFinite(v.rowOffset) &&
    typeof v.scrollTop === 'number' &&
    Number.isFinite(v.scrollTop) &&
    v.scrollTop >= 0 &&
    typeof v.scrollLeft === 'number' &&
    Number.isFinite(v.scrollLeft) &&
    v.scrollLeft >= 0
  )
}

export type SetAutoOrderRequest =
  | { playlistUuid: string; action: 'preview' }
  | { playlistUuid: string; action: 'remember-view'; view: SetAutoOrderView }
  | { playlistUuid: string; action: 'set-blocks'; op: 'lock' | 'unlock'; itemIds: string[] }
  | {
      playlistUuid: string
      action: 'apply'
      mode: SetAutoOrderMode
      order: SetAutoOrderUndo
      blocks?: SetOrderBlock[]
      view?: SetAutoOrderView
    }
  | { playlistUuid: string; action: 'undo'; undo: SetAutoOrderUndo; view?: SetAutoOrderView }

export type SetAutoOrderResult =
  | {
      status: 'preview'
      tracks: SetAutoOrderSong[]
      plans: SetAutoOrderPlans
      savedView: SetAutoOrderView | null
      blocks: SetOrderBlock[]
    }
  | { status: 'ordered'; undo: SetAutoOrderUndo }
  | { status: 'blocks-updated'; blocks: SetOrderBlock[] }
  | { status: 'remembered' | 'restored' | 'unchanged' | 'conflict' | 'failed' | 'rejected' }

export type SetAutoOrderSong = Pick<
  ISongInfo,
  | 'title'
  | 'artist'
  | 'genre'
  | 'key'
  | 'bpm'
  | 'energyAlgorithmVersion'
  | 'energyScore'
  | 'energySourceGridSignature'
  | 'fileMissing'
  | 'neteasePendingDownload'
> & {
  setItemId: string
  bpmDisplay?: string
  dynamicBpms?: number[]
  beatGridMap?: Pick<NonNullable<ISongInfo['beatGridMap']>, 'signature'>
  energyAnalysis?: Pick<SongEnergyAnalysisV5, 'highEnergyCoverageScore' | 'drivingScore'>
}

export type SetAutoOrderPlan = { orderedIds: string[]; tempoHintBefore: string[] }
export type SetAutoOrderPlans = {
  modes: Record<SetAutoOrderMode, SetAutoOrderPlan>
  comparableEnergyCount: number
}

export const getSetAutoOrderEnergy = (song: SetAutoOrderSong) => {
  if (song.fileMissing || song.neteasePendingDownload || !Number.isFinite(song.energyScore)) return
  if (
    song.energySourceGridSignature &&
    song.energySourceGridSignature !== song.beatGridMap?.signature
  )
    return
  if (song.dynamicBpms && !song.energySourceGridSignature) return
  return normalizeSongEnergyScore(song.energyScore)
}

const normalizeTag = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_–—-]+/gu, ' ')
    .trim()
const validTempo = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

export function readOrderTrack(song: SetAutoOrderSong) {
  const available = !song.fileMissing && !song.neteasePendingDownload
  const bpms = available ? (song.dynamicBpms ?? [song.bpm]).filter(validTempo) : []
  const low = bpms.reduce((a, b) => Math.min(a, b), Infinity)
  const high = bpms.reduce((a, b) => Math.max(a, b), 0)
  const energy = getSetAutoOrderEnergy(song)
  return {
    id: song.setItemId,
    logBpm: bpms.length ? (Math.log2(low) + Math.log2(high)) / 2 : undefined,
    dynamic: !!song.dynamicBpms,
    key: available ? normalizeCamelotKey(song.key || '') : '',
    energy,
    version:
      energy !== undefined &&
      Number.isInteger(song.energyAlgorithmVersion) &&
      song.energyAlgorithmVersion! > 0
        ? song.energyAlgorithmVersion
        : undefined,
    coverage: song.energyAnalysis?.highEnergyCoverageScore,
    drive: song.energyAnalysis?.drivingScore,
    genres: available
      ? (song.genre || '')
          .split(/[,;/|]/u)
          .map(normalizeTag)
          .filter(Boolean)
      : [],
    artist: available ? normalizeTag(song.artist || '') : ''
  }
}
type Track = ReturnType<typeof readOrderTrack>

export function orderKeyDistance(a: string, b: string, harmonyMode: HarmonyMode = 'fuzzy') {
  return harmonyDistance(a, b, harmonyMode)
}

export function compareOrderPair(
  a: Track,
  b: Track,
  keyPriority = 0.5,
  energyWeight = 0.5,
  harmonyMode: HarmonyMode = 'fuzzy'
) {
  const sameScale = a.version !== undefined && a.version === b.version
  const energyGap = sameScale ? Math.abs(a.energy! - b.energy!) : undefined
  const knownKey = !!(a.key && b.key)
  const move = knownKey ? harmonyMove(a.key, b.key, harmonyMode) : undefined
  const harmonic = !!move && move !== 'distant'
  const key = orderKeyDistance(a.key, b.key, harmonyMode)
  let tempo = 1.5
  let hintGap = 0
  let closeTempo = false
  if (a.logBpm !== undefined && b.logBpm !== undefined) {
    const gap = Math.abs(a.logBpm - b.logBpm)
    const direct = gap * 24
    const octaveDistance = Math.abs(gap - 1)
    const octave = octaveDistance <= Math.log2(1.08) ? octaveDistance * 24 + 1.25 : Infinity
    tempo = Math.min(12, direct, octave)
    if (a.dynamic || b.dynamic) {
      tempo = (tempo + 1.5) / 2
    } else {
      closeTempo = direct <= 1.1
      if (direct <= octave && gap >= Math.log2(1.08)) hintGap = gap
    }
  }
  const genre =
    !a.genres.length || !b.genres.length
      ? 0.35
      : a.genres.some((g) => b.genres.includes(g))
        ? 0
        : 0.7
  // A large tempo discontinuity costs disproportionately more than several
  // small steps. A remote key alone never triggers an audition hint.
  const base =
    (tempo + 0.2 * Math.max(0, tempo - 2) ** 2) * (2 * (1 - keyPriority)) +
    key * (2 * keyPriority) +
    (energyGap === undefined ? 1 : energyGap / 16) * (2 * energyWeight) +
    genre +
    (a.artist && a.artist === b.artist ? 0.45 : 0)
  let variation = 0
  let slope = 0
  if (closeTempo && harmonic && energyGap !== undefined && energyGap <= 5) {
    for (const [left, right] of [
      [a.coverage, b.coverage],
      [a.drive, b.drive]
    ]) {
      if (
        left === undefined ||
        right === undefined ||
        !Number.isFinite(left) ||
        !Number.isFinite(right)
      )
        continue
      variation += Math.abs(right - left)
      slope += right - left
    }
  }
  return {
    base: Math.round(1000 * base),
    variation: Math.round(variation),
    slope: Math.round(slope),
    hintGap
  }
}

function finishOrder(
  ordered: readonly Track[],
  harmonyMode: HarmonyMode = 'fuzzy'
): SetAutoOrderPlan {
  const hints: { id: string; gap: number }[] = []
  for (let index = 1; index < ordered.length; index += 1) {
    const gap = compareOrderPair(ordered[index - 1], ordered[index], 0.5, 0.5, harmonyMode).hintGap
    if (gap) hints.push({ id: ordered[index].id, gap })
  }
  return {
    orderedIds: ordered.map((track) => track.id),
    tempoHintBefore: hints
      .sort((a, b) => b.gap - a.gap)
      .slice(0, 3)
      .map((hint) => hint.id)
  }
}

/**
 * 每一块是一个不可拆的单位：内部顺序固定，搜索时整块移动。
 * 含有无法移动曲目的块留在原位，避免为了挪块而拆开它。
 */
function orderLockedTracks(
  all: readonly Track[],
  tracks: readonly Track[],
  movable: (track: Track) => boolean,
  locked: readonly SetOrderBlock[],
  edge: (from: number, to: number) => number,
  position: (track: number, slot: number) => number,
  comparators: Array<(a: Track, b: Track) => number>
) {
  const indexOf = new Map(all.map((track, index) => [track.id, index]))
  const trackIndexByAll = new Array<number>(all.length).fill(-1)
  let trackCursor = 0
  for (let index = 0; index < all.length; index += 1) {
    if (index === 0 || movable(all[index])) trackIndexByAll[index] = trackCursor++
  }
  const frozen = new Set<number>()
  const ranges: number[][] = []
  for (const block of locked) {
    const indices = block.itemIds.map((id) => indexOf.get(id)!)
    if (indices.some((index) => index !== 0 && !movable(all[index]))) {
      for (const index of indices) frozen.add(index)
    } else ranges.push(indices)
  }
  const slots: number[] = []
  for (let index = 0; index < all.length; index += 1) {
    if ((index === 0 || movable(all[index])) && !frozen.has(index)) slots.push(index)
  }
  const blockAt = new Map<number, number>()
  ranges.forEach((range, rangeIndex) => {
    for (const index of range) blockAt.set(index, rangeIndex)
  })
  const units: { trackIndexes: number[]; originStart: number }[] = []
  const seenRanges = new Set<number>()
  for (const allIndex of slots) {
    const rangeIndex = blockAt.get(allIndex)
    if (rangeIndex !== undefined) {
      if (seenRanges.has(rangeIndex)) continue
      seenRanges.add(rangeIndex)
      units.push({
        trackIndexes: ranges[rangeIndex].map((index) => trackIndexByAll[index]),
        originStart: slots.indexOf(ranges[rangeIndex][0])
      })
      continue
    }
    units.push({ trackIndexes: [trackIndexByAll[allIndex]], originStart: slots.indexOf(allIndex) })
  }
  const pinFirst = !frozen.has(0)
  const widths = units.map((unit) => unit.trackIndexes.length)
  const fits = (start: number, width: number) => {
    if (start < 0 || start + width > slots.length) return false
    for (let offset = 1; offset < width; offset += 1) {
      if (slots[start + offset] !== slots[start] + offset) return false
    }
    return true
  }
  const seeds = comparators.map((compare) => {
    const rest = units
      .map((unit, index) => ({ index, track: tracks[unit.trackIndexes[0]] }))
      .filter((unit) => !pinFirst || unit.index !== 0)
      .sort((a, b) => compare(a.track, b.track) || a.index - b.index)
      .map((unit) => unit.index)
    return pinFirst ? [0, ...rest] : rest
  })
  const unitOrder = searchUnitOrder(
    widths,
    {
      fits,
      edge: (from, to) => edge(units[from].trackIndexes.at(-1)!, units[to].trackIndexes[0]),
      position: (unit, start) =>
        units[unit].trackIndexes.reduce(
          (sum, track, offset) => sum + position(track, start + offset),
          0
        ),
      movement: (unit, start) =>
        units[unit].trackIndexes.reduce(
          (sum, _track, offset) =>
            sum + Number(units[unit].originStart + offset !== start + offset),
          0
        )
    },
    seeds,
    pinFirst
  )
  const ordered = all.slice()
  let cursor = 0
  const written = new Set<number>()
  for (const unit of unitOrder) {
    for (const track of units[unit].trackIndexes) {
      const destination = slots[cursor++]
      ordered[destination] = tracks[track]
      written.add(track)
    }
  }
  if (cursor !== slots.length || written.size !== slots.length) return all.slice()
  return ordered
}

function prepareOrder(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = [],
  harmonyMode: HarmonyMode = 'fuzzy'
) {
  const all = songs.map(readOrderTrack)
  const scales = new Map<number, number[]>()
  for (const t of all) {
    if (t.version === undefined || t.energy === undefined) continue
    const scale = scales.get(t.version)
    if (scale) scale.push(t.energy)
    else scales.set(t.version, [t.energy])
  }
  for (const [version, scale] of scales) {
    if (scale.length < 2) scales.delete(version)
    else scale.sort((a, b) => a - b)
  }
  const hasScale = (t: Track) => t.version !== undefined && scales.has(t.version)
  const movable = (t: Track) =>
    t.logBpm !== undefined || !!t.key || hasScale(t) || !!t.genres.length
  const tracks = all.filter((t, i) => i === 0 || movable(t))
  const n = tracks.length
  const locked = normalizeSetOrderBlocks(
    songs.map((song) => song.setItemId),
    blocks
  )
  const pairs = new Map<number, ReturnType<typeof compareOrderPair>>()
  const directed = harmonyMode === 'mood'
  const pair = (a: number, b: number) => {
    const first = directed ? a : Math.min(a, b)
    const second = directed ? b : Math.max(a, b)
    const key = first * n + second
    let p = pairs.get(key)
    if (!p) {
      p = compareOrderPair(tracks[first], tracks[second], 0.5, 0.5, harmonyMode)
      if (pairs.size >= 180000) pairs.clear()
      pairs.set(key, p)
    }
    return p
  }
  const canonical = (compare: (a: Track, b: Track) => number) => [
    0,
    ...tracks
      .map((_, i) => i)
      .slice(1)
      .sort((a, b) => compare(tracks[a], tracks[b]) || (tracks[a].id < tracks[b].id ? -1 : 1))
  ]

  function plan(mode: SetAutoOrderMode): SetAutoOrderPlan {
    const targets = new Map<number, number[]>()
    if (mode !== 'steady') {
      for (const [version, scale] of scales) {
        const values = [...scale]
        const opener = tracks[0]
        if (opener.version === version) values.splice(values.indexOf(opener.energy!), 1)
        if (mode === 'lower') values.reverse()
        targets.set(
          version,
          Array.from({ length: n }, (_, i) => {
            const fraction = Math.max(0, i - 1) / Math.max(1, n - 2)
            const target = values[Math.round(fraction * (values.length - 1))]
            if (opener.version !== version) return target
            return target + (opener.energy! - target) * Math.max(0, 0.7 - fraction * 2.8)
          })
        )
      }
    }
    const position = (track: number, slot: number) => {
      const t = tracks[track]
      const curve = t.version !== undefined && targets.get(t.version)
      return curve ? Math.round((1000 * Math.abs(t.energy! - curve[slot])) / 14) : 0
    }
    const edge = (a: number, b: number) => {
      const p = pair(a, b)
      if (mode === 'steady') return p.base + p.variation
      if (a === 0) return p.base
      const slope = directed || a < b ? p.slope : -p.slope
      return p.base + Math.max(0, mode === 'raise' ? -slope : slope)
    }
    const byTempo = (a: Track, b: Track) => (a.logBpm ?? 0) - (b.logBpm ?? 0)
    // Centre each cohort independently so that a seed never orders raw
    // scores from different energy algorithms against one another.
    const relativeEnergy = (t: Track) => {
      const scale = t.version !== undefined && scales.get(t.version)
      return scale ? t.energy! - scale[Math.floor(scale.length / 2)] : 0
    }
    const byEnergy = (a: Track, b: Track) =>
      (mode === 'lower' ? -1 : 1) * (relativeEnergy(a) - relativeEnergy(b))
    const seeds =
      n <= EXACT_SET_ORDER_LIMIT
        ? []
        : [
            canonical((a, b) => byEnergy(a, b) || byTempo(a, b)),
            canonical((a, b) => byTempo(a, b) || byEnergy(a, b)),
            canonical((a, b) => -byTempo(a, b) || byEnergy(a, b))
          ]
    const byPair = [
      (a: Track, b: Track) => byEnergy(a, b) || byTempo(a, b),
      (a: Track, b: Track) => byTempo(a, b) || byEnergy(a, b),
      (a: Track, b: Track) => -byTempo(a, b) || byEnergy(a, b)
    ]
    if (locked.length) {
      return finishOrder(
        orderLockedTracks(all, tracks, movable, locked, edge, position, byPair),
        harmonyMode
      )
    }
    const order = searchSetOrder(n, { edge, position }, seeds)
    let slot = 0
    const ordered = all.map((t, i) => (i === 0 || movable(t) ? tracks[order[slot++]] : t))
    return finishOrder(ordered, harmonyMode)
  }
  return { plan, comparableEnergyCount: all.filter(hasScale).length }
}

export function buildSetAutoOrderPlans(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = [],
  harmonyMode: HarmonyMode = 'fuzzy'
): SetAutoOrderPlans {
  const { plan, comparableEnergyCount } = prepareOrder(songs, blocks, harmonyMode)
  return {
    modes: { steady: plan('steady'), raise: plan('raise'), lower: plan('lower') },
    comparableEnergyCount
  }
}

export function buildSetAutoOrder(
  songs: readonly SetAutoOrderSong[],
  mode: SetAutoOrderMode = 'raise',
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = [],
  harmonyMode: HarmonyMode = 'fuzzy'
) {
  return prepareOrder(songs, blocks, harmonyMode).plan(mode).orderedIds
}
