import { isHarmonicMixCompatible, normalizeCamelotKey } from './keyDisplay'
import { EXACT_TRACK_ORDER_LIMIT, searchSetOrder } from './setAutoOrderSearch'
import {
  improveUnitOrder,
  normalizeSetOrderBlocks,
  searchUnitOrder,
  type SetOrderBlock
} from './setOrderBlocks'
import { normalizeSongEnergyScore } from './songEnergy'
import { summarizeSongBeatGridV2Bpm } from './songBeatGridMapV2'
import type { SongEnergyAnalysisV5 } from './songEnergy'
import type { SetTransitionClips } from './setTransitionAudition'
import type { ISongInfo } from '../types/globals'

type SetAutoOrderSequence = {
  previousIds: string[]
  orderedIds: string[]
}

export type SetAutoOrderUndo = SetAutoOrderSequence & {
  receiptId: string
  previousBlocks: SetOrderBlock[]
  orderedBlocks: SetOrderBlock[]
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
  | { playlistUuid: string; action: 'audition'; fromId: string; toId: string }
  | { playlistUuid: string; action: 'cancel-audition' }
  | { playlistUuid: string; action: 'remember-view'; view: SetAutoOrderView }
  | { playlistUuid: string; action: 'set-blocks'; op: 'lock' | 'unlock'; itemIds: string[] }
  | {
      playlistUuid: string
      action: 'apply'
      mode: SetAutoOrderMode
      order: SetAutoOrderSequence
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
  | { status: 'audition'; clips: SetTransitionClips }
  | { status: 'cancelled' }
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

export const toSetAutoOrderSong = (song: ISongInfo, setItemId: string): SetAutoOrderSong => {
  const tempo = summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm)
  return {
    setItemId,
    title: song.title || song.fileName,
    artist: song.artist,
    genre: song.genre,
    bpm: tempo.isDynamic ? undefined : tempo.values[0],
    dynamicBpms: tempo.isDynamic ? tempo.values : undefined,
    bpmDisplay: tempo.displayText,
    key: song.key,
    energyScore: song.energyScore,
    energyAlgorithmVersion: song.energyAlgorithmVersion,
    energyAnalysis:
      song.energyAnalysis && song.energyAnalysis.version === song.energyAlgorithmVersion
        ? {
            highEnergyCoverageScore: song.energyAnalysis.highEnergyCoverageScore,
            drivingScore: song.energyAnalysis.drivingScore
          }
        : undefined,
    energySourceGridSignature: song.energySourceGridSignature,
    beatGridMap: song.beatGridMap && { signature: song.beatGridMap.signature },
    fileMissing: song.fileMissing,
    neteasePendingDownload: song.neteasePendingDownload
  }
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

export function orderKeyDistance(a: string, b: string) {
  if (!a || !b) return 1.5
  if (a === b) return 0
  return isHarmonicMixCompatible(a, b) ? 0.6 : 3
}

// 125 → 135 等刚好相差 8% 的组合，两次 log2 相减会落在阈值下方几个浮点单位。
const tempoThreshold = Math.log2(1.08)
const logTolerance = 1e-12
export const isSetOrderOctaveGap = (gap: number) =>
  Math.abs(gap - 1) <= tempoThreshold + logTolerance

export function compareOrderPair(a: Track, b: Track, keyPriority = 0.5, energyWeight = 0.5) {
  const sameScale = a.version !== undefined && a.version === b.version
  const energyGap = sameScale ? Math.abs(a.energy! - b.energy!) : undefined
  const knownKey = !!(a.key && b.key)
  const harmonic = knownKey && isHarmonicMixCompatible(a.key, b.key)
  const key = orderKeyDistance(a.key, b.key)
  let tempo = 1.5
  let hintGap = 0
  let closeTempo = false
  if (a.logBpm !== undefined && b.logBpm !== undefined) {
    const gap = Math.abs(a.logBpm - b.logBpm)
    const direct = gap * 24
    const octaveDistance = Math.abs(gap - 1)
    const octave = isSetOrderOctaveGap(gap) ? octaveDistance * 24 + 1.25 : Infinity
    tempo = Math.min(12, direct, octave)
    if (a.dynamic || b.dynamic) {
      tempo = (tempo + 1.5) / 2
    } else {
      closeTempo = direct <= 1.1
      if (direct <= octave && gap >= tempoThreshold - logTolerance) hintGap = gap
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

function finishOrder(ordered: readonly Track[]): SetAutoOrderPlan {
  const hints: { id: string; gap: number }[] = []
  for (let index = 1; index < ordered.length; index += 1) {
    const gap = compareOrderPair(ordered[index - 1], ordered[index]).hintGap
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

/** 手动调整后按当前相邻关系重算提示，无需重新搜索曲序。 */
export function getSetOrderTempoHints(songs: readonly SetAutoOrderSong[]): string[] {
  return finishOrder(songs.map(readOrderTrack)).tempoHintBefore
}

/**
 * 每一块是一个不可拆的单位：内部顺序固定，搜索时整块移动。
 * 含有无法移动曲目的块留在原位，避免为了挪块而拆开它。
 */
function prepareLockedUnits(
  all: readonly Track[],
  movable: (track: Track) => boolean,
  locked: readonly SetOrderBlock[]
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
  for (const [originStart, allIndex] of slots.entries()) {
    const rangeIndex = blockAt.get(allIndex)
    if (rangeIndex !== undefined) {
      if (seenRanges.has(rangeIndex)) continue
      seenRanges.add(rangeIndex)
      units.push({
        trackIndexes: ranges[rangeIndex].map((index) => trackIndexByAll[index]),
        originStart
      })
      continue
    }
    units.push({ trackIndexes: [trackIndexByAll[allIndex]], originStart })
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
  const trackSlots = slots.map((index) => trackIndexByAll[index])
  return { units, pinFirst, widths, slots, trackSlots, fits }
}

type LockedUnits = ReturnType<typeof prepareLockedUnits>

/** 连续空位里的相邻单元都能交换。若每段空位只有一个单元，则只能交换等宽的块。 */
function canReorderUnits({ units, pinFirst, widths, slots }: LockedUnits): boolean {
  const first = pinFirst ? 1 : 0
  const seen = new Set<number>()
  for (let index = first; index < units.length; index++) {
    const { originStart } = units[index]
    if (index > first && slots[originStart] === slots[originStart - 1] + 1) return true
    if (seen.has(widths[index])) return true
    seen.add(widths[index])
  }
  return false
}

function orderLockedTracks(
  all: readonly Track[],
  tracks: readonly Track[],
  { units, pinFirst, widths, slots, trackSlots, fits }: LockedUnits,
  edge: (from: number, to: number) => number,
  position: (track: number, slot: number) => number,
  comparators: Array<(a: Track, b: Track) => number>
) {
  const seeds = comparators.map((compare) => {
    const rest = units
      .map((unit, index) => ({ index, track: tracks[unit.trackIndexes[0]] }))
      .filter((unit) => !pinFirst || unit.index !== 0)
      .sort((a, b) => compare(a.track, b.track) || (a.track.id < b.track.id ? -1 : 1))
      .map((unit) => unit.index)
    return pinFirst ? [0, ...rest] : rest
  })
  // 冻结块里的有效曲目仍在演出曲序中。两侧只与块的入口、出口计分，
  // 不把隔着整个块的两首当成相邻曲目，也不压缩它们在能量曲线上的位置。
  const slotCost = (track: number, slot: number) => {
    const actual = trackSlots[slot]
    let total = position(track, actual)
    if (actual > 0 && trackSlots[slot - 1] !== actual - 1) total += edge(actual - 1, track)
    if (actual + 1 < tracks.length && trackSlots[slot + 1] !== actual + 1)
      total += edge(track, actual + 1)
    return total
  }
  const unitOrder = searchUnitOrder(
    widths,
    {
      fits,
      edge: (from, to, start) =>
        trackSlots[start] === trackSlots[start - 1] + 1
          ? edge(units[from].trackIndexes.at(-1)!, units[to].trackIndexes[0])
          : 0,
      position: (unit, start) =>
        units[unit].trackIndexes.reduce(
          (sum, track, offset) => sum + slotCost(track, start + offset),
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
  following?: SetAutoOrderSong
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
  const layout = locked.length ? prepareLockedUnits(all, movable, locked) : undefined
  const pairs = new Map<number, ReturnType<typeof compareOrderPair>>()
  const pair = (a: number, b: number) => {
    const low = Math.min(a, b)
    const high = Math.max(a, b)
    const key = low * n + high
    let p = pairs.get(key)
    if (!p) {
      p = compareOrderPair(tracks[low], tracks[high])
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
    const transition = (p: ReturnType<typeof compareOrderPair>, slope = p.slope) => {
      if (mode === 'steady') return p.base + p.variation
      return p.base + Math.max(0, mode === 'raise' ? -slope : slope)
    }
    const edge = (a: number, b: number) => {
      const p = pair(a, b)
      return transition(p, a === 0 ? 0 : a < b ? p.slope : -p.slope)
    }
    // 选段后第一首留在原位，只为最后一个可排位置计入与它的交接，不参与能量目标。
    const after = following && readOrderTrack(following)
    const exitCosts = after && tracks.map((track) => transition(compareOrderPair(track, after)))
    const lastSlot = n - 1
    const position = (track: number, slot: number) => {
      const t = tracks[track]
      const curve = t.version !== undefined && targets.get(t.version)
      const cost = curve ? Math.round((1000 * Math.abs(t.energy! - curve[slot])) / 14) : 0
      return exitCosts && slot === lastSlot ? cost + exitCosts[track] : cost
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
      n <= EXACT_TRACK_ORDER_LIMIT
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
    if (layout) {
      return finishOrder(orderLockedTracks(all, tracks, layout, edge, position, byPair))
    }
    const seed = searchSetOrder(n, { edge, position }, seeds, EXACT_TRACK_ORDER_LIMIT)
    // 交换两首会同时打断两处已有衔接。大 SET 再尝试单曲插入，只有总成本下降才移动。
    const order =
      n <= EXACT_TRACK_ORDER_LIMIT
        ? seed
        : improveUnitOrder(
            seed,
            tracks.map(() => 1),
            { edge, position, fits: () => true },
            true
          )
    let slot = 0
    const ordered = all.map((t, i) => (i === 0 || movable(t) ? tracks[order[slot++]] : t))
    return finishOrder(ordered)
  }
  return {
    plan,
    comparableEnergyCount: all.filter(hasScale).length,
    canReorder: () => (layout ? canReorderUnits(layout) : n >= 3)
  }
}

export function buildSetAutoOrderPlans(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = []
): SetAutoOrderPlans {
  const { plan, comparableEnergyCount } = prepareOrder(songs, blocks)
  return {
    modes: { steady: plan('steady'), raise: plan('raise'), lower: plan('lower') },
    comparableEnergyCount
  }
}

export function buildSetAutoOrder(
  songs: readonly SetAutoOrderSong[],
  mode: SetAutoOrderMode = 'raise',
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = []
) {
  return prepareOrder(songs, blocks).plan(mode).orderedIds
}

export type SetRangeEligibility = 'ok' | 'select' | 'disjoint' | 'block' | 'fixed'

function prepareRange(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly SetOrderBlock[],
  selectedIds: readonly string[]
) {
  const selected = new Set(selectedIds)
  if (selected.size < 2) return 'select'
  const first = songs.findIndex((song) => selected.has(song.setItemId))
  const end = first + selected.size
  if (first < 0 || end > songs.length) return 'disjoint'
  for (let i = first; i < end; i++) {
    if (!selected.has(songs[i].setItemId)) return 'disjoint'
  }
  const included: SetOrderBlock[] = []
  for (const block of blocks) {
    if (!block.itemIds.some((id) => selected.has(id))) continue
    if (!block.itemIds.every((id) => selected.has(id))) return 'block'
    included.push(block)
  }

  // 与整单一致，越过缺失和无分析的条目取最近的可比较边界。
  // 只借前一首作为固定入口，未选中的条目始终不进入可移动范围。
  const usable = (song: SetAutoOrderSong) => {
    const track = readOrderTrack(song)
    return (
      track.logBpm !== undefined ||
      !!track.key ||
      track.version !== undefined ||
      !!track.genres.length
    )
  }
  let left = first - 1
  let right = end
  while (left > 0 && !usable(songs[left])) left--
  while (right < songs.length && !usable(songs[right])) right++
  const range = songs.slice(first, end)
  if (left >= 0) range.unshift(songs[left])
  const order = prepareOrder(range, included, songs[right])
  if (!order.canReorder()) return 'fixed'
  return { first, end, plan: order.plan }
}

export function getSetRangeEligibility(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly SetOrderBlock[],
  selectedIds: readonly string[]
): SetRangeEligibility {
  const range = prepareRange(songs, blocks, selectedIds)
  return typeof range === 'string' ? range : 'ok'
}

export function buildSetRangeOrder(
  songs: readonly SetAutoOrderSong[],
  mode: SetAutoOrderMode,
  blocks: readonly SetOrderBlock[],
  selectedIds: readonly string[]
): string[] {
  const ids = songs.map((song) => song.setItemId)
  const range = prepareRange(songs, blocks, selectedIds)
  if (typeof range === 'string') return ids
  const { orderedIds } = range.plan(mode)
  return [
    ...ids.slice(0, range.first),
    ...orderedIds.slice(range.first ? 1 : 0),
    ...ids.slice(range.end)
  ]
}
