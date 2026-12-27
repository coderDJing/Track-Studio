import type { HarmonyMode } from './mixtapeHarmony'
import type { SetCueAnswer, SetCuePreview } from './setCueSelection'
import type { SetBridgeOptions, SetBridgePlan } from './setAutoOrderBridge'
import {
  FUZZY_HARMONIC,
  KEY_COUNT,
  MOOD_HARMONIC,
  compareOrderPair,
  compileOrderPairMatrices,
  getSetAutoOrderEnergy,
  orderKeyDistance,
  readOrderTrack,
  resolveOrderTrackTempos,
  type OrderParsedTrack
} from './setAutoOrderPairMatrix'
import { EXACT_TRACK_ORDER_LIMIT, searchSetOrder } from './setAutoOrderSearch'
import {
  settleUnitOrder,
  normalizeSetOrderBlocks,
  searchUnitOrder,
  type SetOrderBlock
} from './setOrderBlocks'
import { hasUsableSongEnergyAnalysis, type SongEnergyAnalysisV5 } from './songEnergy'
import type { SetTransitionClips } from './setTransitionAudition'
import { summarizeSongBeatGridV2Bpm } from './songBeatGridMapV2'
import type { ISongInfo } from '../types/globals'

export { isSetOrderOctaveGap } from './setAutoOrderPairMatrix'
export {
  compareOrderPair,
  getSetAutoOrderEnergy,
  orderKeyDistance,
  readOrderTrack,
  resolveOrderTrackTempos
}

export type SetAutoOrderSequence = {
  previousIds: string[]
  orderedIds: string[]
}

export type SetAutoOrderUndo = SetAutoOrderSequence & {
  receiptId: string
  previousBlocks: SetOrderBlock[]
  orderedBlocks: SetOrderBlock[]
}

export const SET_AUTO_ORDER_MODES = ['steady', 'raise', 'lower', 'peak', 'wave'] as const
export type SetAutoOrderMode = (typeof SET_AUTO_ORDER_MODES)[number]

export const SET_AUTO_ORDER_PRIORITIES = ['balanced', 'harmonic', 'tempoEnergy'] as const
export type SetAutoOrderPriority = (typeof SET_AUTO_ORDER_PRIORITIES)[number]

export const SET_AUTO_ORDER_HARMONY_OPTIONS = ['auto', 'fuzzy', 'mood'] as const
export type SetAutoOrderHarmonyOption = (typeof SET_AUTO_ORDER_HARMONY_OPTIONS)[number]

export type SetAutoOrderOptions = {
  priority?: SetAutoOrderPriority
  keepFirst?: boolean
  keepLast?: boolean
  harmonyMode?: SetAutoOrderHarmonyOption
}

export const DEFAULT_SET_AUTO_ORDER_PRIORITY: SetAutoOrderPriority = 'balanced'

export const isSetAutoOrderPriority = (value: unknown): value is SetAutoOrderPriority =>
  typeof value === 'string' && (SET_AUTO_ORDER_PRIORITIES as readonly string[]).includes(value)

export const isSetAutoOrderHarmonyOption = (value: unknown): value is SetAutoOrderHarmonyOption =>
  typeof value === 'string' && (SET_AUTO_ORDER_HARMONY_OPTIONS as readonly string[]).includes(value)

export type SetAutoOrderView = {
  mode: SetAutoOrderMode
  harmonyMode?: SetAutoOrderHarmonyOption
  rowKey: string
  rowOffset: number
  scrollTop: number
  scrollLeft: number
  priority?: SetAutoOrderPriority
  keepFirst?: boolean
  keepLast?: boolean
}

export function isSetAutoOrderView(view: unknown): view is SetAutoOrderView {
  if (!view || typeof view !== 'object') return false
  const v = view as Partial<SetAutoOrderView>
  return (
    v.mode !== undefined &&
    SET_AUTO_ORDER_MODES.includes(v.mode) &&
    (v.harmonyMode === undefined || isSetAutoOrderHarmonyOption(v.harmonyMode)) &&
    (v.priority === undefined || isSetAutoOrderPriority(v.priority)) &&
    (v.keepFirst === undefined || typeof v.keepFirst === 'boolean') &&
    (v.keepLast === undefined || typeof v.keepLast === 'boolean') &&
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
  | {
      action: 'bridge'
      playlistUuid: string
      baseIds: string[]
      blocks: SetOrderBlock[]
      bridge: SetBridgeOptions
    }
  | {
      playlistUuid: string
      action: 'preview'
      options?: SetAutoOrderOptions
      draftBlocks?: SetOrderBlock[]
      draftOrderIds?: string[]
    }
  | { playlistUuid: string; action: 'cancel-preview' }
  | { playlistUuid: string; action: 'audition'; fromId: string; toId: string }
  | { playlistUuid: string; action: 'cancel-audition' }
  | { playlistUuid: string; action: 'remember-view'; view: SetAutoOrderView }
  | { playlistUuid: string; action: 'set-blocks'; op: 'lock' | 'unlock'; itemIds: string[] }
  | {
      playlistUuid: string
      action: 'apply'
      mode: SetAutoOrderMode
      priority?: SetAutoOrderPriority
      keepFirst?: boolean
      keepLast?: boolean
      order: SetAutoOrderSequence
      cueAnswer?: SetCueAnswer
      blocks?: SetOrderBlock[]
      view?: SetAutoOrderView
    }
  | { playlistUuid: string; action: 'undo'; undo: SetAutoOrderUndo; view?: SetAutoOrderView }

export type SetAutoOrderResult =
  | SetCuePreview
  | { status: 'bridged'; plan: SetBridgePlan; additions: SetAutoOrderSong[] }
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
  | {
      status:
        'remembered' | 'restored' | 'unchanged' | 'conflict' | 'failed' | 'rejected' | 'canceled'
    }

export type SetAutoOrderGridClip = {
  startSec: number
  bpm: number
}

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
  durationSec?: number
  dynamicBpms?: number[]
  beatGridMap?: Pick<NonNullable<ISongInfo['beatGridMap']>, 'signature'> & {
    clips?: readonly SetAutoOrderGridClip[]
  }
  energyAnalysis?: Pick<
    SongEnergyAnalysisV5,
    'highEnergyCoverageScore' | 'drivingScore' | 'energyCurve'
  >
}

export type SetAutoOrderPlan = { orderedIds: string[]; tempoHintBefore: string[] }
export type SetAutoOrderPlans = {
  modes: Record<SetAutoOrderMode, SetAutoOrderPlan>
  comparableEnergyCount: number
}

const parseDurationSeconds = (duration: unknown): number | undefined => {
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) return duration
  if (typeof duration !== 'string') return undefined
  const parts = duration
    .trim()
    .split(':')
    .map((part) => Number(part))
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return undefined
  }
  const total = parts.reduce((acc, value) => acc * 60 + value, 0)
  return total > 0 ? total : undefined
}

export const toSetAutoOrderSong = (song: ISongInfo, setItemId: string): SetAutoOrderSong => {
  const tempo = summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm)
  const usableEnergy = hasUsableSongEnergyAnalysis(song)
  const durationSec = parseDurationSeconds(song.duration)
  return {
    setItemId,
    title: song.title || song.fileName,
    artist: song.artist,
    genre: song.genre,
    ...(durationSec !== undefined ? { durationSec } : {}),
    bpm: tempo.isDynamic ? undefined : tempo.values[0],
    dynamicBpms: tempo.isDynamic ? tempo.values : undefined,
    bpmDisplay: tempo.displayText,
    key: song.key,
    energyScore: usableEnergy ? song.energyScore : undefined,
    energyAlgorithmVersion: usableEnergy ? song.energyAlgorithmVersion : undefined,
    energyAnalysis:
      usableEnergy &&
      song.energyAnalysis &&
      song.energyAnalysis.version === song.energyAlgorithmVersion
        ? {
            highEnergyCoverageScore: song.energyAnalysis.highEnergyCoverageScore,
            drivingScore: song.energyAnalysis.drivingScore,
            ...(song.energyAnalysis.energyCurve
              ? { energyCurve: song.energyAnalysis.energyCurve }
              : {})
          }
        : undefined,
    energySourceGridSignature: song.energySourceGridSignature,
    beatGridMap: song.beatGridMap && {
      signature: song.beatGridMap.signature,
      clips: song.beatGridMap.clips.map((clip) => ({
        startSec: clip.startSec,
        bpm: clip.bpm
      }))
    },
    fileMissing: song.fileMissing,
    neteasePendingDownload: song.neteasePendingDownload
  }
}

type Track = OrderParsedTrack

export const resolvePriorityWeights = (priority: SetAutoOrderPriority = 'balanced') => {
  if (priority === 'harmonic') {
    return { keyPriority: 0.8, energyWeight: 0.35, slotScale: 0.82 }
  }
  if (priority === 'tempoEnergy') {
    return { keyPriority: 0.2, energyWeight: 0.85, slotScale: 1.35 }
  }
  return { keyPriority: 0.5, energyWeight: 0.5, slotScale: 1 }
}

export const resolveSetArcFractionRatio = (fraction: number, mode: SetAutoOrderMode): number => {
  const u = Math.max(0, Math.min(1, fraction))
  if (mode === 'lower') return 1 - u
  if (mode === 'peak') {
    return Math.max(0, Math.min(1, 0.18 + 0.82 * Math.sin(Math.PI * u ** 1.15)))
  }
  if (mode === 'wave') {
    const wave = Math.sin(2.5 * Math.PI * u)
    return Math.max(0, Math.min(1, 0.15 + 0.45 * u + 0.4 * wave * wave))
  }
  return u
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
  locked: readonly SetOrderBlock[],
  keepFirst: boolean,
  keepLast: boolean
) {
  const lastAllIndex = all.length - 1
  const isParticipatory = (allIndex: number) =>
    (keepFirst && allIndex === 0) ||
    (keepLast && allIndex === lastAllIndex) ||
    movable(all[allIndex])

  const indexOf = new Map(all.map((track, index) => [track.id, index]))
  const trackIndexByAll = new Array<number>(all.length).fill(-1)
  let trackCursor = 0
  for (let index = 0; index < all.length; index += 1) {
    if (isParticipatory(index)) trackIndexByAll[index] = trackCursor++
  }
  const frozen = new Set<number>()
  const ranges: number[][] = []
  for (const block of locked) {
    const indices = block.itemIds.map((id) => indexOf.get(id)!)
    if (indices.some((index) => !isParticipatory(index))) {
      for (const index of indices) frozen.add(index)
    } else ranges.push(indices)
  }
  const slots: number[] = []
  for (let index = 0; index < all.length; index += 1) {
    if (isParticipatory(index) && !frozen.has(index)) slots.push(index)
  }

  const blockAt = new Map<number, number>()
  ranges.forEach((range, rangeIndex) => {
    for (const index of range) blockAt.set(index, rangeIndex)
  })
  const units: { trackIndexes: number[]; originStart: number; canonicalId: string }[] = []
  const seenRanges = new Set<number>()
  for (const [originStart, allIndex] of slots.entries()) {
    const rangeIndex = blockAt.get(allIndex)
    if (rangeIndex !== undefined) {
      if (seenRanges.has(rangeIndex)) continue
      seenRanges.add(rangeIndex)
      const trackIndexes = ranges[rangeIndex].map((index) => trackIndexByAll[index])
      units.push({
        trackIndexes,
        originStart,
        canonicalId: all[allIndex].id
      })
      continue
    }
    const trackIdx = trackIndexByAll[allIndex]
    units.push({
      trackIndexes: [trackIdx],
      originStart,
      canonicalId: all[allIndex].id
    })
  }
  const pinFirst = keepFirst && !frozen.has(0)
  const pinLast = keepLast && !frozen.has(lastAllIndex) && units.length > 1
  const lastUnitIdx = units.length - 1
  const widths = units.map((unit) => unit.trackIndexes.length)
  const fits = (start: number, width: number) => {
    if (start < 0 || start + width > slots.length) return false
    for (let offset = 1; offset < width; offset += 1) {
      if (slots[start + offset] !== slots[start] + offset) return false
    }
    return true
  }
  const trackSlots = slots.map((index) => trackIndexByAll[index])
  return { units, pinFirst, pinLast, widths, slots, trackSlots, fits, lastUnitIdx }
}

type LockedUnits = ReturnType<typeof prepareLockedUnits>

/** 连续空位里的相邻单元都能交换。若每段空位只有一个单元，则只能交换等宽的块。 */
function canReorderUnits({ units, pinFirst, pinLast, widths, slots }: LockedUnits): boolean {
  const first = pinFirst ? 1 : 0
  const seen = new Set<number>()
  for (let index = first; index < units.length - Number(pinLast); index++) {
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
  { units, pinFirst, pinLast, widths, slots, trackSlots, fits, lastUnitIdx }: LockedUnits,
  edge: (from: number, to: number, toSlot: number) => number,
  position: (track: number, slot: number) => number,
  comparators: Array<(a: Track, b: Track) => number>,
  slotTrends: readonly ('rise' | 'fall' | 'flat')[]
) {
  if (units.length < 2) return all.slice()
  const seeds = comparators.map((compare) => {
    const rest = units
      .map((unit, index) => ({
        index,
        track: tracks[unit.trackIndexes[0]],
        canonicalId: unit.canonicalId
      }))
      .filter((unit) => (!pinFirst || unit.index !== 0) && (!pinLast || unit.index !== lastUnitIdx))
      .sort((a, b) => compare(a.track, b.track) || (a.canonicalId < b.canonicalId ? -1 : 1))
      .map((unit) => unit.index)
    const seeded = pinFirst ? [0, ...rest] : rest
    if (pinLast) seeded.push(lastUnitIdx)
    return seeded
  })
  // 冻结块里的有效曲目仍在演出曲序中。两侧只与块的入口、出口计分，
  // 不把隔着整个块的两首当成相邻曲目，也不压缩它们在能量曲线上的位置。
  const slotCost = (track: number, slot: number) => {
    const actual = trackSlots[slot]
    let total = position(track, actual)
    if (actual > 0 && trackSlots[slot - 1] !== actual - 1) total += edge(actual - 1, track, actual)
    if (actual + 1 < tracks.length && trackSlots[slot + 1] !== actual + 1)
      total += edge(track, actual + 1, actual + 1)
    return total
  }
  // 断开的槽位独立成一类，避免跨冻结块计入并不存在的直接衔接。
  const unitSlotRegimes = new Uint8Array(slots.length + 1)
  const unitRepSlot = new Int32Array(4).fill(-1)
  for (let s = 1; s < slots.length; s++) {
    const trend = slotTrends[trackSlots[s]]
    const r =
      trackSlots[s] !== trackSlots[s - 1] + 1 ? 3 : trend === 'rise' ? 0 : trend === 'fall' ? 1 : 2
    unitSlotRegimes[s] = r
    if (unitRepSlot[r] < 0) unitRepSlot[r] = s
  }
  const unitOrder = searchUnitOrder(
    widths,
    {
      fits,
      edge: (from, to, start) =>
        trackSlots[start] === trackSlots[start - 1] + 1
          ? edge(units[from].trackIndexes.at(-1)!, units[to].trackIndexes[0], trackSlots[start])
          : 0,
      position: (unit, start) =>
        units[unit].trackIndexes.reduce(
          (sum, track, offset) =>
            sum +
            slotCost(track, start + offset) +
            (offset
              ? edge(units[unit].trackIndexes[offset - 1], track, trackSlots[start + offset])
              : 0),
          0
        ),
      movement: (unit, start) =>
        units[unit].trackIndexes.reduce(
          (sum, _track, offset) =>
            sum + Number(units[unit].originStart + offset !== start + offset),
          0
        ),
      slotRegimes: unitSlotRegimes,
      slotRegimeCount: 4,
      representativeSlotForRegime: unitRepSlot
    },
    seeds,
    pinFirst,
    pinLast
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

const normalizeOrderOptions = (
  optionsOrHarmony?: SetAutoOrderOptions | HarmonyMode
): Required<SetAutoOrderOptions> => {
  if (typeof optionsOrHarmony === 'string') {
    return {
      priority: 'balanced',
      keepFirst: false,
      keepLast: false,
      harmonyMode: optionsOrHarmony
    }
  }
  return {
    priority: isSetAutoOrderPriority(optionsOrHarmony?.priority)
      ? optionsOrHarmony.priority
      : 'balanced',
    keepFirst: Boolean(optionsOrHarmony?.keepFirst),
    keepLast: Boolean(optionsOrHarmony?.keepLast),
    harmonyMode: optionsOrHarmony?.harmonyMode ?? 'auto'
  }
}

function prepareOrder(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = [],
  optionsOrHarmony?: SetAutoOrderOptions | HarmonyMode,
  following?: SetAutoOrderSong
) {
  const options = normalizeOrderOptions(optionsOrHarmony)
  const { keyPriority, energyWeight, slotScale } = resolvePriorityWeights(options.priority)
  const keepFirst = options.keepFirst
  const keepLast = options.keepLast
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
  const lastAllIndex = all.length - 1
  const tracks = all.filter(
    (t, i) => (keepFirst && i === 0) || (keepLast && i === lastAllIndex) || movable(t)
  )
  const n = tracks.length
  const locked = normalizeSetOrderBlocks(
    songs.map((song) => song.setItemId),
    blocks
  )

  const layout = locked.length
    ? prepareLockedUnits(all, movable, locked, keepFirst, keepLast)
    : undefined
  // UI 仅询问选区是否可排时，无需构建整个曲对矩阵。
  let matrices: ReturnType<typeof compileOrderPairMatrices> | undefined

  const offset = keepFirst ? 0 : 1
  const freeTrackIndices = tracks
    .map((_, i) => i)
    .filter((i) => (!keepFirst || i !== 0) && (!keepLast || i !== n - 1))

  const canonicalFree = (compare: (a: Track, b: Track) => number) => [
    0,
    ...freeTrackIndices
      .slice()
      .sort((a, b) => compare(tracks[a], tracks[b]) || (tracks[a].id < tracks[b].id ? -1 : 1))
      .map((i) => i + offset)
  ]

  function plan(mode: SetAutoOrderMode): SetAutoOrderPlan {
    if (n <= 1) {
      return finishOrder(all)
    }
    const { fuzzyBaseTable, moodBaseTable, variationTable, slopeTable } = (matrices ??=
      compileOrderPairMatrices(tracks, keyPriority, energyWeight))
    const freeFirstSlot = keepFirst ? 1 : 0
    const freeLastSlot = keepLast && n > (keepFirst ? 2 : 1) ? n - 2 : n - 1
    const freeSpan = Math.max(1, freeLastSlot - freeFirstSlot)
    const slotRatios =
      mode === 'steady'
        ? null
        : Array.from({ length: n }, (_, slot) => {
            if (keepFirst && slot === 0) return mode === 'lower' ? 1 : 0.1
            if (keepLast && slot === n - 1) {
              return mode === 'raise' || mode === 'wave' ? 1 : 0.18
            }
            const fraction = Math.max(0, slot - freeFirstSlot) / freeSpan
            return resolveSetArcFractionRatio(fraction, mode)
          })

    const targets = new Map<number, number[]>()
    if (mode !== 'steady') {
      for (const [version, scale] of scales) {
        const values = [...scale]
        const opener = keepFirst ? tracks[0] : undefined
        if (opener && opener.version === version) {
          const idx = values.indexOf(opener.energy!)
          if (idx >= 0) values.splice(idx, 1)
        }
        const closer = keepLast && n > 1 ? tracks[n - 1] : undefined
        if (closer && closer !== opener && closer.version === version && values.length > 1) {
          const idx = values.indexOf(closer.energy!)
          if (idx >= 0) values.splice(idx, 1)
        }
        if (!values.length) continue
        targets.set(
          version,
          Array.from({ length: n }, (_, slot) => {
            if (keepFirst && slot === 0 && opener?.version === version) return opener.energy!
            if (keepLast && slot === n - 1 && closer?.version === version) return closer.energy!
            const fraction = Math.max(0, slot - freeFirstSlot) / freeSpan
            const ratio = resolveSetArcFractionRatio(fraction, mode)
            let target = values[Math.round(ratio * (values.length - 1))]
            if (opener && opener.version === version) {
              target += (opener.energy! - target) * Math.max(0, 0.7 - fraction * 2.8)
            }
            if (closer && closer.version === version) {
              target += (closer.energy! - target) * Math.max(0, 0.7 - (1 - fraction) * 2.8)
            }
            return target
          })
        )
      }
    }

    const slotTrends: Array<'rise' | 'fall' | 'flat'> = Array.from({ length: n }, (_, toSlot) => {
      if (mode === 'steady' || toSlot <= 0) return 'flat'
      if (mode === 'raise') return 'rise'
      if (mode === 'lower') return 'fall'
      const prevRatio = slotRatios![Math.max(0, toSlot - 1)]
      const curRatio = slotRatios![Math.min(n - 1, toSlot)]
      if (curRatio > prevRatio + 1e-4) return 'rise'
      if (curRatio < prevRatio - 1e-4) return 'fall'
      return 'flat'
    })

    const resolveSlotHarmony = (toSlot?: number): HarmonyMode => {
      if (options.harmonyMode === 'fuzzy' || options.harmonyMode === 'mood') {
        return options.harmonyMode
      }
      const trend =
        toSlot !== undefined && toSlot >= 0 && toSlot < n
          ? slotTrends[toSlot]
          : mode === 'raise'
            ? 'rise'
            : 'flat'
      return trend === 'rise' ? 'mood' : 'fuzzy'
    }

    // 只把选区之后的可用曲目作为出口，保留原位置且不参与选区的能量目标。
    const after = following && readOrderTrack(following)
    const exitCosts =
      after &&
      tracks.map((track) => {
        const { base, variation, slope } = compareOrderPair(
          track,
          after,
          keyPriority,
          energyWeight,
          resolveSlotHarmony(n - 1)
        )
        const trend = slotTrends[n - 1]
        if (trend === 'flat') return base + variation
        return base + Math.max(0, trend === 'rise' ? -slope : slope)
      })
    const position = (track: number, slot: number) => {
      const t = tracks[track]
      const curve = t.version !== undefined && targets.get(t.version)
      const clampedSlot = Math.max(0, Math.min(n - 1, slot))
      const cost = curve
        ? Math.round((1000 * slotScale * Math.abs(t.energy! - curve[clampedSlot])) / 14)
        : 0
      return exitCosts && clampedSlot === n - 1 ? cost + exitCosts[track] : cost
    }

    const edge = (a: number, b: number, toSlot?: number) => {
      if (a === b) return 0
      const harmony = resolveSlotHarmony(toSlot)
      const idx = a * n + b
      const base = harmony === 'mood' ? moodBaseTable[idx] : fuzzyBaseTable[idx]
      const kIdx = tracks[a].keyId * KEY_COUNT + tracks[b].keyId
      const isHarm = harmony === 'mood' ? MOOD_HARMONIC[kIdx] : FUZZY_HARMONIC[kIdx]
      if (mode === 'steady') return base + (isHarm ? variationTable[idx] : 0)
      if ((keepFirst && a === 0) || !isHarm) return base
      const trend =
        toSlot !== undefined && toSlot >= 0 && toSlot < n
          ? slotTrends[toSlot]
          : mode === 'lower'
            ? 'fall'
            : 'rise'
      if (trend === 'flat') return base + variationTable[idx]
      const sl = slopeTable[idx]
      return base + Math.max(0, trend === 'rise' ? -sl : sl)
    }

    const byTempo = (a: Track, b: Track) => (a.logBpm ?? 0) - (b.logBpm ?? 0)
    const relativeEnergy = (t: Track) => {
      const scale = t.version !== undefined && scales.get(t.version)
      return scale ? t.energy! - scale[Math.floor(scale.length / 2)] : 0
    }
    const normalizedQuantile = (t: Track) => {
      const scale = t.version !== undefined && scales.get(t.version)
      if (!scale || scale.length < 2) return 0.5
      const min = scale[0]
      const max = scale[scale.length - 1]
      return max > min ? (t.energy! - min) / (max - min) : 0.5
    }
    const byEnergy = (a: Track, b: Track) =>
      (mode === 'lower' ? -1 : 1) * (relativeEnergy(a) - relativeEnergy(b))
    const buildArcSeed = () => {
      if (mode !== 'peak' && mode !== 'wave') return null
      const freeSorted = freeTrackIndices
        .slice()
        .sort(
          (a, b) =>
            normalizedQuantile(tracks[a]) - normalizedQuantile(tracks[b]) ||
            byTempo(tracks[a], tracks[b]) ||
            (tracks[a].id < tracks[b].id ? -1 : 1)
        )
      const slotOrder = Array.from({ length: freeSorted.length }, (_, idx) => {
        const slot = freeFirstSlot + idx
        const fraction = Math.max(0, slot - freeFirstSlot) / freeSpan
        return { idx, ratio: resolveSetArcFractionRatio(fraction, mode) }
      }).sort((a, b) => a.ratio - b.ratio || a.idx - b.idx)
      const arranged = new Array<number>(freeSorted.length)
      for (let rank = 0; rank < slotOrder.length; rank += 1) {
        arranged[slotOrder[rank].idx] = freeSorted[rank]
      }
      return [0, ...arranged.map((i) => i + offset)]
    }

    const byPair = [
      (a: Track, b: Track) => byEnergy(a, b) || byTempo(a, b),
      (a: Track, b: Track) => byTempo(a, b) || byEnergy(a, b),
      (a: Track, b: Track) => -byTempo(a, b) || byEnergy(a, b)
    ]

    if (layout)
      return finishOrder(orderLockedTracks(all, tracks, layout, edge, position, byPair, slotTrends))

    const searchCount = n + offset - Number(keepLast)
    if (searchCount < 3) {
      return finishOrder(all)
    }

    const arcSeed = buildArcSeed()
    const seeds =
      searchCount <= EXACT_TRACK_ORDER_LIMIT
        ? []
        : [
            ...(arcSeed ? [arcSeed] : []),
            canonicalFree((a, b) => byEnergy(a, b) || byTempo(a, b)),
            canonicalFree((a, b) => byTempo(a, b) || byEnergy(a, b)),
            canonicalFree((a, b) => -byTempo(a, b) || byEnergy(a, b))
          ]

    const slotRegimes = new Uint8Array(searchCount)
    const representativeSlotForRegime = new Int32Array(3).fill(-1)
    for (let toSlot = 1; toSlot < searchCount; toSlot += 1) {
      const realSlot = toSlot - offset
      const trend = realSlot > 0 ? slotTrends[realSlot] : 'flat'
      const regimeId = trend === 'rise' ? 0 : trend === 'fall' ? 1 : 2
      slotRegimes[toSlot] = regimeId
      if (representativeSlotForRegime[regimeId] < 0) {
        representativeSlotForRegime[regimeId] = toSlot
      }
    }

    const searchCosts = {
      edge: (a: number, b: number, toSlot?: number) =>
        a < offset
          ? 0
          : edge(a - offset, b - offset, toSlot !== undefined ? toSlot - offset : undefined),
      position: (node: number, slot: number) => {
        if (node < offset) return 0
        const track = node - offset
        const realSlot = slot - offset
        const basePos = position(track, realSlot)
        return keepLast && slot === searchCount - 1 ? basePos + edge(track, n - 1, n - 1) : basePos
      },
      slotRegimes,
      slotRegimeCount: 3,
      representativeSlotForRegime
    }

    const seed = searchSetOrder(searchCount, searchCosts, seeds, EXACT_TRACK_ORDER_LIMIT)
    const rawOrder =
      searchCount <= EXACT_TRACK_ORDER_LIMIT
        ? seed
        : settleUnitOrder(
            seed,
            seed.map(() => 1),
            { ...searchCosts, fits: () => true },
            true
          )
    const order = offset ? rawOrder.slice(offset).map((node) => node - offset) : rawOrder
    const fullOrder = keepLast ? [...order, n - 1] : order
    let slot = 0
    const ordered = all.map((t, i) =>
      (keepFirst && i === 0) || (keepLast && i === lastAllIndex) || movable(t)
        ? tracks[fullOrder[slot++]]
        : t
    )
    return finishOrder(ordered)
  }

  return {
    plan,
    comparableEnergyCount: all.filter(hasScale).length,
    canReorder: () => (layout ? canReorderUnits(layout) : freeTrackIndices.length >= 2)
  }
}

export function buildSetAutoOrderPlans(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = [],
  optionsOrHarmony?: SetAutoOrderOptions | HarmonyMode
): SetAutoOrderPlans {
  const { plan, comparableEnergyCount } = prepareOrder(songs, blocks, optionsOrHarmony)
  return {
    modes: {
      steady: plan('steady'),
      raise: plan('raise'),
      lower: plan('lower'),
      peak: plan('peak'),
      wave: plan('wave')
    },
    comparableEnergyCount
  }
}

export function buildSetAutoOrder(
  songs: readonly SetAutoOrderSong[],
  mode: SetAutoOrderMode = 'raise',
  blocks: readonly { id?: string; itemIds: readonly string[] }[] = [],
  optionsOrHarmony?: SetAutoOrderOptions | HarmonyMode
) {
  return prepareOrder(songs, blocks, optionsOrHarmony).plan(mode).orderedIds
}

export type SetRangeEligibility = 'ok' | 'select' | 'disjoint' | 'block' | 'fixed'

function prepareRange(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly SetOrderBlock[],
  selectedIds: readonly string[],
  options?: SetAutoOrderOptions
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
  while (left >= 0 && !usable(songs[left])) left--
  while (right < songs.length && !usable(songs[right])) right++
  const range = songs.slice(first, end)
  if (left >= 0) range.unshift(songs[left])
  const order = prepareOrder(
    range,
    included,
    {
      ...options,
      keepFirst: left >= 0 || (first === 0 && !!options?.keepFirst),
      keepLast: end === songs.length && !!options?.keepLast
    },
    songs[right]
  )
  if (!order.canReorder()) return 'fixed'
  return { first, end, hasEntrance: left >= 0, plan: order.plan }
}

export function getSetRangeEligibility(
  songs: readonly SetAutoOrderSong[],
  blocks: readonly SetOrderBlock[],
  selectedIds: readonly string[],
  options?: SetAutoOrderOptions
): SetRangeEligibility {
  const range = prepareRange(songs, blocks, selectedIds, options)
  return typeof range === 'string' ? range : 'ok'
}

export function buildSetRangeOrder(
  songs: readonly SetAutoOrderSong[],
  mode: SetAutoOrderMode,
  blocks: readonly SetOrderBlock[],
  selectedIds: readonly string[],
  options?: SetAutoOrderOptions
): string[] {
  const ids = songs.map((song) => song.setItemId)
  const range = prepareRange(songs, blocks, selectedIds, options)
  if (typeof range === 'string') return ids
  const { orderedIds } = range.plan(mode)
  return [
    ...ids.slice(0, range.first),
    ...orderedIds.slice(Number(range.hasEntrance)),
    ...ids.slice(range.end)
  ]
}
