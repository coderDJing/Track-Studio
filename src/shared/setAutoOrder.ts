import { isHarmonicMixCompatible, normalizeCamelotKey } from './keyDisplay'
import { EXACT_SET_ORDER_LIMIT, searchSetOrder } from './setAutoOrderSearch'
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
  | {
      playlistUuid: string
      action: 'apply'
      mode: SetAutoOrderMode
      order: SetAutoOrderUndo
      view?: SetAutoOrderView
    }
  | { playlistUuid: string; action: 'undo'; undo: SetAutoOrderUndo; view?: SetAutoOrderView }

export type SetAutoOrderResult =
  | {
      status: 'preview'
      tracks: SetAutoOrderSong[]
      plans: SetAutoOrderPlans
      savedView: SetAutoOrderView | null
    }
  | { status: 'ordered'; undo: SetAutoOrderUndo }
  | { status: 'remembered' | 'restored' | 'unchanged' | 'conflict' | 'failed' }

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

export function orderKeyDistance(a: string, b: string) {
  if (!a || !b) return 1.5
  if (a === b) return 0
  return isHarmonicMixCompatible(a, b) ? 0.6 : 3
}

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

function prepareOrder(songs: readonly SetAutoOrderSong[]) {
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
    const position = (track: number, slot: number) => {
      const t = tracks[track]
      const curve = t.version !== undefined && targets.get(t.version)
      return curve ? Math.round((1000 * Math.abs(t.energy! - curve[slot])) / 14) : 0
    }
    const edge = (a: number, b: number) => {
      const p = pair(a, b)
      if (mode === 'steady') return p.base + p.variation
      if (a === 0) return p.base
      const slope = a < b ? p.slope : -p.slope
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
    const order = searchSetOrder(n, { edge, position }, seeds)
    let slot = 0
    const ordered = all.map((t, i) => (i === 0 || movable(t) ? tracks[order[slot++]] : t))
    const hints: { id: string; gap: number }[] = []
    for (let i = 1; i < ordered.length; i++) {
      const gap = compareOrderPair(ordered[i - 1], ordered[i]).hintGap
      if (gap) hints.push({ id: ordered[i].id, gap })
    }
    return {
      orderedIds: ordered.map((t) => t.id),
      tempoHintBefore: hints
        .sort((a, b) => b.gap - a.gap)
        .slice(0, 3)
        .map((h) => h.id)
    }
  }
  return { plan, comparableEnergyCount: all.filter(hasScale).length }
}

export function buildSetAutoOrderPlans(songs: readonly SetAutoOrderSong[]): SetAutoOrderPlans {
  const { plan, comparableEnergyCount } = prepareOrder(songs)
  return {
    modes: { steady: plan('steady'), raise: plan('raise'), lower: plan('lower') },
    comparableEnergyCount
  }
}

export function buildSetAutoOrder(
  songs: readonly SetAutoOrderSong[],
  mode: SetAutoOrderMode = 'raise'
) {
  return prepareOrder(songs).plan(mode).orderedIds
}
