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
import { EXACT_SET_ORDER_LIMIT, searchSetOrder } from './setAutoOrderSearch'
import { normalizeSetOrderBlocks, searchUnitOrder, type SetOrderBlock } from './setOrderBlocks'
import type { SongEnergyAnalysisV5 } from './songEnergy'
import type { ISongInfo } from '../types/globals'

export {
  compareOrderPair,
  getSetAutoOrderEnergy,
  orderKeyDistance,
  readOrderTrack,
  resolveOrderTrackTempos
}

export type SetAutoOrderUndo = {
  previousIds: string[]
  orderedIds: string[]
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
    }
  | { playlistUuid: string; action: 'cancel-preview' }
  | { playlistUuid: string; action: 'remember-view'; view: SetAutoOrderView }
  | { playlistUuid: string; action: 'set-blocks'; op: 'lock' | 'unlock'; itemIds: string[] }
  | {
      playlistUuid: string
      action: 'apply'
      mode: SetAutoOrderMode
      priority?: SetAutoOrderPriority
      keepFirst?: boolean
      keepLast?: boolean
      order: SetAutoOrderUndo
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

/**
 * 每一块是一个不可拆的单位：内部顺序固定，搜索时整块移动。
 * 含有无法移动曲目的块留在原位，避免为了挪块而拆开它。
 */
function orderLockedTracks(
  all: readonly Track[],
  tracks: readonly Track[],
  movable: (track: Track) => boolean,
  locked: readonly SetOrderBlock[],
  keepFirst: boolean,
  keepLast: boolean,
  edge: (from: number, to: number, toSlot?: number) => number,
  position: (track: number, slot: number) => number,
  comparators: Array<(a: Track, b: Track) => number>,
  slotTrends: readonly ('rise' | 'fall' | 'flat')[]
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
  if (slots.length < 2) return all.slice()

  const blockAt = new Map<number, number>()
  ranges.forEach((range, rangeIndex) => {
    for (const index of range) blockAt.set(index, rangeIndex)
  })
  const units: { trackIndexes: number[]; originStart: number; canonicalId: string }[] = []
  const seenRanges = new Set<number>()
  for (const allIndex of slots) {
    const rangeIndex = blockAt.get(allIndex)
    if (rangeIndex !== undefined) {
      if (seenRanges.has(rangeIndex)) continue
      seenRanges.add(rangeIndex)
      const trackIndexes = ranges[rangeIndex].map((index) => trackIndexByAll[index])
      units.push({
        trackIndexes,
        originStart: slots.indexOf(ranges[rangeIndex][0]),
        canonicalId: tracks[trackIndexes[0]].id
      })
      continue
    }
    const trackIdx = trackIndexByAll[allIndex]
    units.push({
      trackIndexes: [trackIdx],
      originStart: slots.indexOf(allIndex),
      canonicalId: tracks[trackIdx].id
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
  const slotToTrackSlot = slots.map((allIdx) => trackIndexByAll[allIdx])
  const resolveTrackSlot = (unitSlot?: number) => {
    if (unitSlot === undefined) return undefined
    const clamped = Math.max(0, Math.min(slotToTrackSlot.length - 1, unitSlot))
    return slotToTrackSlot[clamped]
  }
  const unitSlotRegimes = new Uint8Array(slots.length + 1)
  const unitRepSlot = new Int32Array(3).fill(-1)
  for (let s = 0; s <= slots.length; s += 1) {
    const trackSlot = resolveTrackSlot(s) ?? 0
    const clamped = Math.min(slotTrends.length - 1, Math.max(0, trackSlot))
    const trend = slotTrends[clamped] ?? 'flat'
    const r = trend === 'rise' ? 0 : trend === 'fall' ? 1 : 2
    unitSlotRegimes[s] = r
    if (unitRepSlot[r] < 0) unitRepSlot[r] = s
  }
  const unitOrder = searchUnitOrder(
    widths,
    {
      fits,
      edge: (from, to, toSlot) =>
        edge(units[from].trackIndexes.at(-1)!, units[to].trackIndexes[0], resolveTrackSlot(toSlot)),
      position: (unit, start) =>
        units[unit].trackIndexes.reduce(
          (sum, track, offset) => sum + position(track, resolveTrackSlot(start + offset) ?? 0),
          0
        ),
      movement: (unit, start) =>
        units[unit].trackIndexes.reduce(
          (sum, _track, offset) =>
            sum + Number(units[unit].originStart + offset !== start + offset),
          0
        ),
      slotRegimes: unitSlotRegimes,
      slotRegimeCount: 3,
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
  optionsOrHarmony?: SetAutoOrderOptions | HarmonyMode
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

  const { fuzzyBaseTable, moodBaseTable, variationTable, slopeTable } = compileOrderPairMatrices(
    tracks,
    keyPriority,
    energyWeight
  )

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

    const position = (track: number, slot: number) => {
      const t = tracks[track]
      const curve = t.version !== undefined && targets.get(t.version)
      const clampedSlot = Math.max(0, Math.min(n - 1, slot))
      return curve
        ? Math.round((1000 * slotScale * Math.abs(t.energy! - curve[clampedSlot])) / 14)
        : 0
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

    if (locked.length) {
      return finishOrder(
        orderLockedTracks(
          all,
          tracks,
          movable,
          locked,
          keepFirst,
          keepLast,
          edge,
          position,
          byPair,
          slotTrends
        )
      )
    }

    const searchCount = n + offset - Number(keepLast)
    if (searchCount < 3) {
      return finishOrder(all)
    }

    const arcSeed = buildArcSeed()
    const seeds =
      searchCount <= EXACT_SET_ORDER_LIMIT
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

    const rawOrder = searchSetOrder(searchCount, searchCosts, seeds)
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

  return { plan, comparableEnergyCount: all.filter(hasScale).length }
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
