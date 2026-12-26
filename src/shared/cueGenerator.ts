import type { ISongInfo, ISongHotCue, ISongMemoryCue } from '../types/globals'
import type { CueAnchor, CuePosition, CueRule, CueTemplate } from './cueTemplates'
import { normalizeSongHotCues, resolveSongHotCueLabel } from './hotCues'
import { normalizeSongMemoryCues, songMemoryCueKey } from './memoryCues'
import { PLAYBACK_RANGE_SECTION_LABELS } from './playbackRange'
import { songDurationSecondsOrZero } from './songDuration'
import { hasCompletedStructureAnalysis } from './songStructure'
import {
  resolveSongStructureTimeline,
  type ResolvedSongStructureSection
} from './songStructureTimeline'
import {
  createSongBeatGridMapV2FromFixedGrid,
  SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL
} from './songBeatGridMapV2'
import {
  createUnifiedSongBeatGridRuntime,
  type UnifiedSongBeatGridLine
} from './songBeatGridRuntime'

export type CueSkipReason =
  | 'occupied'
  | 'duplicate'
  | 'duration'
  | 'grid'
  | 'structure'
  | 'anchor'
  | 'range'
  | 'crossDrop'
  | 'loopRange'
  | 'capacity'
  | 'unsupported'

export type CuePreviewRow = {
  id: string
  kind: 'hot' | 'memory'
  ruleIndex: number
  slot?: number
  status: 'ready' | 'skipped' | 'excluded'
  reason?: CueSkipReason
  sec?: number
  hotCue?: ISongHotCue
  memoryCue?: ISongMemoryCue
  usedFallback: boolean
}

export type CueGenerationInput = {
  song: ISongInfo
  template: CueTemplate
  durationSec?: number
  sections?: readonly ResolvedSongStructureSection[]
  /** A complete manual selection. An explicit empty list suppresses all automatic Drops. */
  drops?: readonly number[]
  hotCues?: readonly ISongHotCue[]
  memoryCues?: readonly ISongMemoryCue[]
  excluded?: readonly string[]
}

export type CueGenerationResult = {
  hotCues: ISongHotCue[]
  memoryCues: ISongMemoryCue[]
  drops: number[]
  durationSec: number
  sections: readonly ResolvedSongStructureSection[]
  rows: CuePreviewRow[]
  missing: ('grid' | 'structure')[]
}

export const CUE_TEMPLATE_SOURCE = 'frkb-template'

type SectionSpan = Pick<ResolvedSongStructureSection, 'startSec' | 'endSec' | 'kind'>
const millis = (value: number) => Math.round(value * 1000) / 1000

// Count consecutive DROP labels as one anchor only in the Cue projection. The original
// timeline, including every legacy and current segment boundary, stays intact.
export function resolveCueDrops(sections: readonly SectionSpan[]): number[] {
  const drops: number[] = []
  let priorDropEnd = -Infinity
  for (const section of sections) {
    if (PLAYBACK_RANGE_SECTION_LABELS[section.kind] !== 'DROP') {
      priorDropEnd = -Infinity
      continue
    }
    if (section.startSec > priorDropEnd + 0.001) drops.push(millis(section.startSec))
    priorDropEnd = Math.max(priorDropEnd, section.endSec)
  }
  return drops
}

type GridLine = Pick<UnifiedSongBeatGridLine, 'sec' | 'level' | 'bpm'>
const isDuration = (value?: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

function resolveGrid(song: ISongInfo, durationSec: number): GridLine[] {
  if (!durationSec) return []
  // Native PQTZ entries carry the real timestamps for each beat, not only a tempo.
  if (
    song.rekordboxGridEntries?.length &&
    (!song.beatGridMap || song.beatGridMap.source === 'rekordbox')
  ) {
    return song.rekordboxGridEntries
      .filter((entry) => entry.timeMs >= 0 && entry.timeMs <= durationSec * 1000 && entry.bpm > 0)
      .map((entry) => ({
        sec: entry.timeMs / 1000,
        bpm: entry.bpm,
        level: entry.beatNumber === 1 ? 'downbeat' : 'beat'
      }))
  }
  const map =
    song.beatGridMap ??
    (Number.isFinite(song.firstBeatMs) ? createSongBeatGridMapV2FromFixedGrid(song) : null)
  // Runtime ranges are half-open. Include a downbeat exactly on the right edge for
  // backwards counting and loop endpoints. The edge itself is not a playable Cue.
  return createUnifiedSongBeatGridRuntime(map, durationSec + 0.0005)?.lines ?? []
}

/** The grid is expanded just once per song. No clamping here: an invalid offset
 * must not silently become a Cue at the start or a truncated Loop at the end. */
function beatAt(lines: GridLine[], sec: number): number {
  let low = 0
  let high = lines.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (lines[mid].sec <= sec) low = mid
    else high = mid - 1
  }
  const here = lines[low]
  const next = lines[low + 1]
  if (millis(here.sec) === millis(sec)) return low
  if (next && millis(next.sec) === millis(sec)) return low + 1
  const step = next && sec > here.sec ? next.sec - here.sec : 60 / here.bpm
  return low + (sec - here.sec) / step
}

function timeAt(lines: GridLine[], beat: number): number {
  const index = Math.max(0, Math.min(lines.length - 1, Math.floor(beat)))
  const here = lines[index]
  const next = lines[index + 1]
  const step = next && beat > index ? next.sec - here.sec : 60 / here.bpm
  return here.sec + (beat - index) * step
}

type Projection = {
  durationSec: number
  sections: readonly ResolvedSongStructureSection[]
  lines: GridLine[]
  drops: number[]
  manualDrops: boolean
  structureOmitted: boolean
  missing: Set<'grid' | 'structure'>
}
type Target = { position: CuePosition; index: number; sec: number; loopEndSec?: number }
type Placement = Target | CueSkipReason

function references(ctx: Projection, position: CuePosition): number[] {
  const { anchor, edge } = position
  if (anchor === 'start') return [0]
  if (anchor === 'end') return [ctx.durationSec]
  if (anchor === 'downbeat') {
    const first = ctx.lines.find((line) => line.level === 'downbeat')
    return first ? [first.sec] : []
  }
  if (anchor === 'drop') return ctx.drops
  const name = PLAYBACK_RANGE_SECTION_LABELS[anchor]
  return ctx.sections
    .filter((part) => PLAYBACK_RANGE_SECTION_LABELS[part.kind] === name)
    .map((part) => (edge === 'start' ? part.startSec : part.endSec))
}

function positionTargets(ctx: Projection, position: CuePosition, loopBeats?: number): Placement[] {
  const { anchor, occurrence, offset, unit } = position
  if (!ctx.durationSec) return ['duration']
  const needsGrid = anchor === 'downbeat' || offset !== 0 || loopBeats !== undefined
  if (needsGrid && !ctx.lines.length) ctx.missing.add('grid')
  const refs = references(ctx, position)
  if (!refs.length && anchor === 'downbeat') return [ctx.lines.length ? 'anchor' : 'grid']
  if (!refs.length && !ctx.sections.length && !(anchor === 'drop' && ctx.manualDrops)) {
    if (ctx.structureOmitted) return ['anchor']
    ctx.missing.add('structure')
    return ['structure']
  }
  const indexes =
    occurrence === 'each'
      ? refs.map((_, index) => index)
      : [occurrence === 'last' ? refs.length - 1 : occurrence - 1]
  if (!indexes.length) return ['anchor']
  return indexes.map((index): Placement => {
    const base = refs[index]
    if (base === undefined) return 'anchor'
    if (needsGrid && !ctx.lines.length) return 'grid'
    let sec = base
    if (offset) {
      const bars = unit === 'bars'
      let beat = beatAt(ctx.lines, base)
      if (anchor === 'end' && offset < 0) {
        // The file often ends part-way through a bar. Count from its last full
        // boundary, not from an arbitrary fractional beat in the tail silence.
        beat = Math.min(ctx.lines.length - 1, Math.floor(beat))
        if (bars) {
          while (beat >= 0 && ctx.lines[beat]?.level !== 'downbeat') beat--
        }
        if (beat < 0) return 'range'
      }
      sec = timeAt(ctx.lines, beat + offset * (bars ? SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL : 1))
    }
    sec = millis(sec)
    if (!Number.isFinite(sec) || sec < 0 || sec >= ctx.durationSec) return 'range'
    if (anchor === 'drop' && offset < 0 && index > 0 && sec <= refs[index - 1]) {
      return 'crossDrop'
    }
    const target: Target = { position, index, sec }
    if (loopBeats !== undefined) {
      const end = millis(timeAt(ctx.lines, beatAt(ctx.lines, sec) + loopBeats))
      if (!Number.isFinite(end) || end <= sec || end > ctx.durationSec) return 'loopRange'
      target.loopEndSec = end
    }
    return target
  })
}

function describeTarget(rule: CueRule, target: Target): string | undefined {
  if (rule.naming === 'default') return
  if (rule.naming === 'custom') return rule.name.trim() || undefined
  const { anchor, edge, unit, offset } = target.position
  const ordinal = target.index + 1
  const names: Partial<Record<CueAnchor, string>> = {
    start: 'Start',
    end: 'End',
    downbeat: 'First bar',
    drop: offset ? 'D' + ordinal : 'Drop ' + ordinal
  }
  const section = anchor.toUpperCase() + (ordinal > 1 ? ' ' + ordinal : '')
  const label = names[anchor] ?? section + (edge === 'end' ? ' end' : '')
  if (!offset) return label
  return label + (offset > 0 ? ' +' : ' ') + offset + (unit === 'beats' ? ' beats' : '')
}

function buildPoint(rule: CueRule, target: Target): ISongMemoryCue {
  const point: ISongMemoryCue = {
    sec: target.sec,
    source: CUE_TEMPLATE_SOURCE,
    isLoop: false,
    color: rule.color,
    comment: describeTarget(rule, target)
  }
  if (target.loopEndSec !== undefined && rule.loopBeats !== undefined) {
    point.isLoop = true
    point.loopEndSec = target.loopEndSec
    point.loopNumerator = Math.max(1, rule.loopBeats)
    point.loopDenominator = Math.max(1, 1 / rule.loopBeats)
  }
  return point
}

function prepareMemoryAddress(
  song: ISongInfo,
  cues: ISongMemoryCue[],
  point: ISongMemoryCue
): CueSkipReason | undefined {
  if (song.externalSourceKind === 'usb' && cues.length >= 10) return 'capacity'
  if (song.externalLibraryKind !== 'engineDj') return
  // Engine stores one Main Cue and eight addressed Saved Loops.
  if (!point.isLoop) {
    if (cues.some((cue) => !cue.isLoop)) return 'capacity'
    point.engineCue = { kind: 'main' }
    return
  }
  for (let slot = 0; slot < 8; slot++) {
    if (!cues.some((cue) => cue.engineCue?.kind === 'saved-loop' && cue.engineCue.slot === slot)) {
      point.engineCue = { kind: 'saved-loop', slot }
      return
    }
  }
  return 'capacity'
}

function projectTrack(input: CueGenerationInput): Projection {
  const { song, drops } = input
  const timeline =
    input.sections && isDuration(input.durationSec)
      ? undefined
      : resolveSongStructureTimeline({
          song,
          durationSeconds: input.durationSec
        })
  const sections = input.sections ?? timeline?.sections ?? []
  const duration = isDuration(input.durationSec)
    ? input.durationSec
    : timeline?.durationSec || songDurationSecondsOrZero(song.duration)
  const durationSec = isDuration(duration) ? millis(duration) : 0
  const anchors = (drops ?? resolveCueDrops(sections))
    .filter((point) => Number.isFinite(point) && point >= 0 && millis(point) < durationSec)
    .map(millis)
  return {
    durationSec,
    sections,
    lines: resolveGrid(song, durationSec),
    drops: Array.from(new Set(anchors)).sort((a, b) => a - b),
    manualDrops: drops !== undefined,
    structureOmitted:
      song.structureAttempt?.status === 'omitted' && hasCompletedStructureAnalysis(song),
    missing: new Set()
  }
}

export function generateCues(input: CueGenerationInput): CueGenerationResult {
  const { song, template } = input
  const track = projectTrack(input)
  const hotCues = normalizeSongHotCues(input.hotCues ?? song.hotCues)
  const memoryCues = normalizeSongMemoryCues(input.memoryCues ?? song.memoryCues)
  const rows: CuePreviewRow[] = []
  const excluded = new Set(input.excluded)
  // Preserve rule priority when unchecking a point. A lower priority duplicate
  // must not silently take its place. A Memory Loop and a plain Cue may coexist.
  const seenHot = new Set(hotCues.map((point) => point.sec))
  const memoryKey = ({ sec, loopEndSec }: ISongMemoryCue) => songMemoryCueKey({ sec, loopEndSec })
  const seenMemory = new Set(memoryCues.map(memoryKey))
  function projectRule(kind: CuePreviewRow['kind'], rule: CueRule, ruleIndex: number) {
    if (!rule.enabled) return
    const hot = kind === 'hot'
    const slot = hot ? ruleIndex : undefined
    const occupied = hot && hotCues.some((point) => point.slot === slot)
    const unsupported =
      hot && rule.loopBeats !== undefined && song.externalLibraryKind === 'engineDj'
    const targets: Placement[] = occupied
      ? ['occupied']
      : unsupported
        ? ['unsupported']
        : positionTargets(track, rule.position, rule.loopBeats)
    targets.forEach((primary, index) => {
      const byDrop = rule.position.anchor === 'drop' && rule.position.occurrence === 'each'
      const id = [kind, ruleIndex, byDrop ? track.drops[index] : index].join(':')
      const row: CuePreviewRow = {
        id,
        kind,
        ruleIndex,
        slot,
        status: 'skipped',
        usedFallback: false
      }
      rows.push(row)
      let target = primary
      if (
        rule.fallback &&
        (primary === 'anchor' ||
          (primary === 'grid' && rule.position.anchor === 'downbeat') ||
          primary === 'structure' ||
          primary === 'range' ||
          primary === 'loopRange')
      ) {
        target = positionTargets(track, rule.fallback, rule.loopBeats)[0]
        row.usedFallback = typeof target !== 'string'
      }
      if (typeof target === 'string') {
        row.reason = target
        return
      }
      row.sec = target.sec
      const point = buildPoint(rule, target)
      const selected = !excluded.has(id)
      if (slot !== undefined) {
        if (seenHot.has(point.sec)) {
          row.reason = 'duplicate'
          return
        }
        seenHot.add(point.sec)
        row.hotCue = { ...point, slot, label: resolveSongHotCueLabel(slot) }
        if (selected) hotCues.push(row.hotCue)
      } else {
        const key = memoryKey(point)
        const conflict = seenMemory.has(key)
          ? 'duplicate'
          : prepareMemoryAddress(song, memoryCues, point)
        if (conflict) {
          row.reason = conflict
          return
        }
        seenMemory.add(key)
        row.memoryCue = point
        if (selected) memoryCues.push(point)
      }
      row.status = selected ? 'ready' : 'excluded'
    })
  }
  template.hot.forEach((rule, i) => projectRule('hot', rule, i))
  template.memory.forEach((rule, i) => projectRule('memory', rule, i))
  return {
    hotCues: hotCues.sort((a, b) => a.slot - b.slot),
    memoryCues: normalizeSongMemoryCues(memoryCues),
    drops: track.drops,
    durationSec: track.durationSec,
    sections: track.sections,
    rows,
    missing: Array.from(track.missing)
  }
}
