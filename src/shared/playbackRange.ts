import { isMeasuredKind, productSectionKind } from './songStructureEngine/sectionNames'
import {
  createSongBeatGridRuntimeV2,
  resolveSongBeatGridRuntimeV2BeatJumpSec,
  SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL,
  type SongBeatGridMapV2
} from './songBeatGridMapV2'
import {
  normalizeSongStructureAnalysis,
  type SongStructureAnalysis,
  type SongStructureSection,
  type SongStructureSectionKind
} from './songStructure'

export const PLAYBACK_RANGE_SECTION_KINDS = [
  'intro',
  'body',
  'build',
  'lift',
  'breakdown',
  'bridge',
  'outro',
  'groove',
  'drop'
] as const satisfies readonly SongStructureSectionKind[]

export const PLAYBACK_RANGE_SECTION_LABELS: Record<SongStructureSectionKind, string> = {
  intro: 'INTRO',
  body: 'GROOVE',
  build: 'BUILD',
  lift: 'DROP',
  breakdown: 'BREAKDOWN',
  bridge: 'BRIDGE',
  outro: 'OUTRO',
  groove: 'GROOVE',
  drop: 'DROP'
}

// Count in playback order by visible name so legacy and current kinds share a sequence.
export function sectionDisplayLabels(sections: readonly { kind: SongStructureSectionKind }[]) {
  const totals = new Map<string, number>()
  const labels = sections.map(({ kind }) => {
    const name = PLAYBACK_RANGE_SECTION_LABELS[kind]
    const ordinal = (totals.get(name) ?? 0) + 1
    totals.set(name, ordinal)
    return { name, ordinal }
  })
  return labels.map(({ name, ordinal }) => (totals.get(name) === 1 ? name : `${name} ${ordinal}`))
}

// One checkbox per DJ label, including both current and legacy analysis keys.
export const PLAYBACK_RANGE_SECTION_OPTIONS = [
  ...new Set(Object.values(PLAYBACK_RANGE_SECTION_LABELS))
].map((label) => ({
  label,
  kinds: PLAYBACK_RANGE_SECTION_KINDS.filter(
    (kind) => PLAYBACK_RANGE_SECTION_LABELS[kind] === label
  )
}))

export const DEFAULT_PLAYBACK_RANGE_SECTION_KINDS = [
  'lift',
  'drop'
] as const satisfies readonly SongStructureSectionKind[]

export type PlaybackRangeMode = 'custom' | 'section'
export type PlaybackRangeSectionMatchMode = 'all' | 'first' | 'last'
export const PLAYBACK_RANGE_SECTION_PRE_ROLL_BARS = [0, 1, 2, 4, 8] as const
export type PlaybackRangeSectionPreRollBars = (typeof PLAYBACK_RANGE_SECTION_PRE_ROLL_BARS)[number]

export type PlaybackRangeSettingsLike = {
  enablePlaybackRange?: unknown
  playbackRangeMode?: unknown
  playbackRangeSectionKinds?: unknown
  playbackRangeSectionMatchMode?: unknown
  playbackRangeSectionPreRollBars?: unknown
  startPlayPercent?: unknown
  endPlayPercent?: unknown
}

export type PlaybackSectionRange = {
  startSec: number
  endSec: number
  kinds: SongStructureSectionKind[]
}

export type PlaybackRangePercentRange = {
  startPercent: number
  endPercent: number
}

export type PlaybackRangeHandleVisual = {
  visible: boolean
  locked: boolean
  startPercent: number
  endPercent: number
  lockedRanges: PlaybackRangePercentRange[]
}

export type PlaybackSectionRangeStatus = 'disabled' | 'custom' | 'unanalysed' | 'no-match' | 'ready'

export type PlaybackSectionRangeResolution = {
  mode: PlaybackRangeMode
  status: PlaybackSectionRangeStatus
  ranges: PlaybackSectionRange[]
}

const SECTION_RANGE_MERGE_GAP_SEC = 0.15

const isSectionKind = (value: unknown): value is SongStructureSectionKind =>
  PLAYBACK_RANGE_SECTION_KINDS.some((kind) => kind === value)

const uniqueKindsInDisplayOrder = (input: Iterable<unknown>) => {
  const selected = new Set<SongStructureSectionKind>()
  for (const item of input) {
    const kind = isMeasuredKind(item) ? productSectionKind(item) : item
    if (isSectionKind(kind)) selected.add(kind)
  }
  return PLAYBACK_RANGE_SECTION_KINDS.filter((kind) => selected.has(kind))
}

export const normalizePlaybackRangeMode = (value: unknown): PlaybackRangeMode =>
  value === 'section' ? 'section' : 'custom'

export const normalizePlaybackRangeSectionMatchMode = (
  value: unknown
): PlaybackRangeSectionMatchMode => {
  if (value === 'first' || value === 'last') return value
  return 'all'
}

export const normalizePlaybackRangeSectionPreRollBars = (
  value: unknown
): PlaybackRangeSectionPreRollBars =>
  PLAYBACK_RANGE_SECTION_PRE_ROLL_BARS.find((bars) => bars === value) ?? 0

export const normalizePlaybackRangeSectionKinds = (
  value: unknown,
  fallback: readonly SongStructureSectionKind[] = DEFAULT_PLAYBACK_RANGE_SECTION_KINDS
): SongStructureSectionKind[] => {
  const source = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
  const normalized = uniqueKindsInDisplayOrder(source)
  return normalized.length ? normalized : [...fallback]
}

export const clampPlaybackRangePercent = (value: unknown, fallback: number) => {
  const raw = typeof value === 'number' ? value : Number(value)
  const safe = Number.isFinite(raw) ? raw : fallback
  return Math.min(Math.max(safe, 0), 100)
}

export const isPlaybackSectionRangeMode = (setting: PlaybackRangeSettingsLike) =>
  setting.enablePlaybackRange === true &&
  normalizePlaybackRangeMode(setting.playbackRangeMode) === 'section'

const resolvePositiveSeconds = (value: unknown) => {
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0
}

type TimedSection = Pick<SongStructureSection, 'kind' | 'startSec' | 'endSec'>

const mergePlaybackSectionRanges = (ranges: PlaybackSectionRange[]) => {
  const sorted = [...ranges].sort((left, right) => left.startSec - right.startSec)
  const merged: PlaybackSectionRange[] = []
  for (const range of sorted) {
    const previous = merged[merged.length - 1]
    if (previous && range.startSec <= previous.endSec + SECTION_RANGE_MERGE_GAP_SEC) {
      previous.endSec = Math.max(previous.endSec, range.endSec)
      previous.kinds = uniqueKindsInDisplayOrder([...previous.kinds, ...range.kinds])
      continue
    }
    merged.push({ ...range, kinds: [...range.kinds] })
  }
  return merged
}

const pickPlaybackRangeSections = (
  sections: readonly TimedSection[],
  setting: PlaybackRangeSettingsLike
) => {
  const selectedKinds = normalizePlaybackRangeSectionKinds(setting.playbackRangeSectionKinds)
  const matchMode = normalizePlaybackRangeSectionMatchMode(setting.playbackRangeSectionMatchMode)
  const matching = sections.filter((section) => selectedKinds.includes(section.kind))
  if (matchMode === 'all') return matching

  const picked: TimedSection[] = []
  for (const kind of selectedKinds) {
    const sectionsForKind = matching.filter((section) => section.kind === kind)
    const section =
      matchMode === 'first' ? sectionsForKind[0] : sectionsForKind[sectionsForKind.length - 1]
    if (section) picked.push(section)
  }
  return picked.sort((left, right) => left.startSec - right.startSec)
}

// 只改试听起点，不移动真实段落。一次解析整首拍网，跨速度变化也按实际拍序倒数。
export const resolvePlaybackSectionTargets = (
  sections: readonly TimedSection[],
  setting: PlaybackRangeSettingsLike,
  durationSec: number,
  structure?: SongStructureAnalysis,
  beatGridMap?: SongBeatGridMapV2
): TimedSection[] => {
  const selected = pickPlaybackRangeSections(sections, setting)
  if (!selected.length) return []
  const bars = normalizePlaybackRangeSectionPreRollBars(setting.playbackRangeSectionPreRollBars)
  const beats = bars * SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL
  const grid = beats && beatGridMap ? createSongBeatGridRuntimeV2(beatGridMap, durationSec) : null
  const fixedBpm =
    structure && 'bpm' in structure && !structure.beatGridSignature ? structure.bpm : undefined
  return selected.flatMap(({ startSec, endSec, kind }) => {
    const start = Math.max(0, startSec)
    const end = Math.min(durationSec, endSec)
    if (end <= start) return []
    let target = start
    if (grid && (!structure?.beatGridSignature || grid.signature === structure.beatGridSignature)) {
      target = resolveSongBeatGridRuntimeV2BeatJumpSec(grid, start, -beats) ?? start
    } else if (beats && fixedBpm && !beatGridMap) {
      // 旧版固定拍网直接在段落分析中保存速度。
      target = Math.max(0, start - (beats * 60) / fixedBpm)
    }
    return [{ kind, startSec: target, endSec: end }]
  })
}

export const resolvePlaybackSectionRangeResolution = (
  setting: PlaybackRangeSettingsLike,
  songStructure: unknown,
  durationSec?: unknown,
  beatGridMap?: SongBeatGridMapV2
): PlaybackSectionRangeResolution => {
  const mode = normalizePlaybackRangeMode(setting.playbackRangeMode)
  if (setting.enablePlaybackRange !== true) {
    return { mode, status: 'disabled', ranges: [] }
  }
  if (mode !== 'section') {
    return { mode, status: 'custom', ranges: [] }
  }

  const structure = normalizeSongStructureAnalysis(songStructure)
  if (!structure) {
    return { mode, status: 'unanalysed', ranges: [] }
  }

  const timelineDuration = resolvePositiveSeconds(durationSec) || structure.durationSec
  const targets = resolvePlaybackSectionTargets(
    structure.sections,
    setting,
    timelineDuration,
    structure,
    beatGridMap
  )
  const ranges = targets.map(({ startSec, endSec, kind }) => ({ startSec, endSec, kinds: [kind] }))

  const mergedRanges = mergePlaybackSectionRanges(ranges)
  return {
    mode,
    status: mergedRanges.length ? 'ready' : 'no-match',
    ranges: mergedRanges
  }
}

export const resolveInitialPlaybackRangeStartSec = (
  setting: PlaybackRangeSettingsLike,
  songStructure: unknown,
  durationSec: number,
  beatGridMap?: SongBeatGridMapV2
) => {
  if (setting.enablePlaybackRange !== true || durationSec <= 0) return 0
  const mode = normalizePlaybackRangeMode(setting.playbackRangeMode)
  if (mode === 'section') {
    const resolution = resolvePlaybackSectionRangeResolution(
      setting,
      songStructure,
      durationSec,
      beatGridMap
    )
    return resolution.status === 'ready' ? (resolution.ranges[0]?.startSec ?? 0) : 0
  }
  return (durationSec * clampPlaybackRangePercent(setting.startPlayPercent, 0)) / 100
}

export const resolveCustomPlaybackRangeEndSec = (
  setting: PlaybackRangeSettingsLike,
  durationSec: number
) =>
  durationSec > 0 ? (durationSec * clampPlaybackRangePercent(setting.endPlayPercent, 100)) / 100 : 0

export const findCurrentOrUpcomingPlaybackSectionRange = (
  ranges: readonly PlaybackSectionRange[],
  currentSec: number,
  toleranceSec = 0.05
) => {
  const safeCurrent = Math.max(0, Number(currentSec) || 0)
  const current = ranges.find(
    (range) =>
      safeCurrent >= range.startSec - toleranceSec && safeCurrent <= range.endSec + toleranceSec
  )
  if (current) return current
  return ranges.find((range) => range.startSec > safeCurrent + toleranceSec) ?? null
}

export const findCrossedPlaybackSectionRange = (
  ranges: readonly PlaybackSectionRange[],
  previousSec: number,
  currentSec: number,
  toleranceSec = 0.05
) => {
  if (currentSec < previousSec) return null
  return (
    ranges.find((range) => {
      const effectiveEnd = Math.max(range.endSec - toleranceSec, 0)
      return currentSec >= effectiveEnd && previousSec < effectiveEnd
    }) ?? null
  )
}

export const findNextPlaybackSectionRange = (
  ranges: readonly PlaybackSectionRange[],
  afterSec: number,
  toleranceSec = 0.05
) => ranges.find((range) => range.startSec > afterSec + toleranceSec) ?? null

export const secondsToPlaybackRangePercent = (seconds: number, durationSec: number) => {
  if (!(durationSec > 0)) return 0
  return Math.min(Math.max((seconds / durationSec) * 100, 0), 100)
}

const toLockedDisplayRanges = (
  ranges: readonly PlaybackSectionRange[],
  durationSec: number
): PlaybackRangePercentRange[] =>
  ranges
    .map((range) => ({
      startPercent: secondsToPlaybackRangePercent(range.startSec, durationSec),
      endPercent: secondsToPlaybackRangePercent(range.endSec, durationSec)
    }))
    .filter((range) => range.endPercent > range.startPercent)

export const resolvePlaybackRangeHandleVisual = (
  setting: PlaybackRangeSettingsLike,
  songStructure: unknown,
  durationSec: number,
  beatGridMap?: SongBeatGridMapV2
): PlaybackRangeHandleVisual => {
  const locked = isPlaybackSectionRangeMode(setting)
  const startPercent = clampPlaybackRangePercent(setting.startPlayPercent, 0)
  const endPercent = clampPlaybackRangePercent(setting.endPlayPercent, 100)
  if (setting.enablePlaybackRange !== true) {
    return {
      visible: false,
      locked,
      startPercent,
      endPercent,
      lockedRanges: []
    }
  }
  if (!locked) {
    return {
      visible: true,
      locked: false,
      startPercent,
      endPercent,
      lockedRanges: []
    }
  }
  const resolution = resolvePlaybackSectionRangeResolution(
    setting,
    songStructure,
    durationSec,
    beatGridMap
  )
  const lockedRanges =
    resolution.status === 'ready' ? toLockedDisplayRanges(resolution.ranges, durationSec) : []
  return {
    visible: lockedRanges.length > 0,
    locked: true,
    startPercent: lockedRanges[0]?.startPercent ?? startPercent,
    endPercent: lockedRanges[0]?.endPercent ?? endPercent,
    lockedRanges
  }
}
