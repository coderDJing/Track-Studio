import { normalizeSongBeatGridMapV2 } from '../../shared/songBeatGridMapV2'
import type { SongStructureSection } from '../../shared/songStructure'
import {
  matchPlaybackSpeed,
  type MashupLimits,
  type MatchPlacement
} from '../../shared/mixtapeLibraryMatch'
import {
  sectionPhraseRoles,
  markedPhraseRoles,
  sectionFit,
  type PhraseRoles
} from '../../shared/mixtapePhraseRoles'
import type { normalizeSongHotCues } from '../../shared/hotCues'

type Input = {
  grid: unknown
  bpm: number
  firstBeatMs: number
  offset: number
  seconds: number
  projectBpm: number
  duration: number
  shift: number
  limits?: MashupLimits
  cues: ReturnType<typeof normalizeSongHotCues>
  sections: SongStructureSection[]
  indexed?: boolean
  vocal: boolean
  source: PhraseRoles
  vocalFrames?: { levels: Float32Array; step: number }
  repeated: boolean
}
type PreparedPlacement = MatchPlacement & { bpm: number; speed: number; placementFit: number }
type Anchor = { sec: number; roles: PhraseRoles; label: string; automatic?: boolean }

// Each clip can change the tempo, the phase, or both. Keep one record per clip,
// even on a long recording; no need to materialize a beat list for every library track.
export type MatchGrid = Pick<Input, 'grid' | 'bpm' | 'offset' | 'firstBeatMs' | 'seconds'>
export function barGrid(input: MatchGrid) {
  const map = normalizeSongBeatGridMapV2(input.grid, { allowSingleClip: true })
  const clips = map?.clips ?? [
    {
      startSec: 0,
      anchorSec: input.firstBeatMs / 1000,
      bpm: input.bpm,
      downbeatBeatOffset: input.offset
    }
  ]
  let nextBar = 1
  const segments = clips.flatMap((clip, i) => {
    if (!(clip.bpm > 0 && Number.isFinite(clip.bpm))) return []
    const barSec = 240 / clip.bpm,
      phase = clip.anchorSec + (clip.downbeatBeatOffset * barSec) / 4
    const first = phase + Math.ceil((clip.startSec - phase - 1e-6) / barSec) * barSec
    const end = Math.min(clips[i + 1]?.startSec ?? Infinity, input.seconds || Infinity)
    const count = Math.max(0, Math.ceil((end - first - 1e-6) / barSec))
    const index = nextBar
    nextBar += count
    return count ? [{ first: Math.max(0, first), index, count, end, barSec, bpm: clip.bpm }] : []
  })
  function at(sec: number) {
    let best: { start: number; bar: number; bpm: number; segmentEnd: number } | undefined
    let lo = 0,
      hi = segments.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (segments[mid].first <= sec) lo = mid + 1
      else hi = mid
    }
    for (const segment of segments.slice(Math.max(0, lo - 1), lo + 1)) {
      const k = Math.max(
        0,
        Math.min(segment.count - 1, Math.round((sec - segment.first) / segment.barSec))
      )
      const start = segment.first + k * segment.barSec
      if (!best || Math.abs(start - sec) < Math.abs(best.start - sec))
        best = { start, bar: segment.index + k, bpm: segment.bpm, segmentEnd: segment.end }
    }
    return best
  }
  return { at, segments }
}

// A short consonant or drum transient cannot establish a whole bar of singing.
// Compare activity to the track's sustained vocal level, with an absolute noise floor.
function vocalEntryBars(grid: ReturnType<typeof barGrid>, frames: Input['vocalFrames']) {
  const entries = new Map<number, number>()
  if (!frames) return entries
  const { levels, step } = frames
  const audible = levels.filter((x) => x >= 0.003).sort()
  if (!audible.length) return entries
  const reference = audible[Math.floor((audible.length - 1) * 0.9)]
  const quiet = Math.max(0.003, reference * 0.08)
  const active = Math.max(0.005, reference * 0.18)
  for (const segment of grid.segments) {
    let quietBars = 0
    const end = Math.min(segment.end, levels.length * step)
    for (let i = 0; i < segment.count; i++) {
      const start = segment.first + i * segment.barSec
      if (start + segment.barSec > end + 1e-6) break
      const lo = Math.max(0, Math.ceil(start / step - 0.5))
      const hi = Math.min(levels.length, Math.ceil((start + segment.barSec) / step - 0.5))
      let near = 0,
        singing = 0
      for (let k = lo; k < hi; k++) {
        if (levels[k] > quiet) near++
        if (levels[k] >= active) singing++
      }
      if (hi === lo) {
        quietBars = 0
        continue
      }
      if (quietBars >= 2 && singing >= Math.max(2, (hi - lo) * 0.2))
        entries.set(segment.index + i, start)
      quietBars = near <= (hi - lo) * 0.08 ? quietBars + 1 : 0
    }
  }
  return entries
}

export function matchPlacements(input: Input) {
  const grid = barGrid(input)
  const speedAt = (bpm: number) =>
    matchPlaybackSpeed(input.projectBpm, bpm, input.shift, input.limits)
  const sections = [...input.sections].sort((a, b) => a.startSec - b.startSec)
  const last = sections.at(-1)
  let outro = last?.kind === 'outro' ? last.startSec : undefined
  // Adjacent outro sections together mark the terminal passage.
  if (outro !== undefined)
    for (
      let i = sections.length - 2;
      i >= 0 && sections[i].kind === 'outro' && sections[i].endSec >= outro - 0.01;
      i--
    )
      outro = sections[i].startSec
  const anchors: Anchor[] = []
  let markedOutro: number | undefined
  for (const cue of [...input.cues].sort((a, b) => a.sec - b.sec)) {
    if (input.seconds && cue.sec >= input.seconds) continue
    const text = [cue.label, cue.comment].join(' ')
    const roles = markedPhraseRoles(text)
    if (roles.backing === 'outro') markedOutro ??= cue.sec
    else if (roles.vocal || roles.backing) {
      markedOutro = undefined
    }
    if (
      !(input.vocal
        ? roles.vocal || /vocal|人声/i.test(text)
        : ['drop', 'groove', 'breakdown', 'build'].includes(roles.backing ?? '') ||
          /mix.?in|主歌|副歌/i.test(text))
    )
      continue
    anchors.push({
      sec: cue.sec,
      roles,
      label:
        cue.comment && /^[A-H]$/.test(cue.label || '')
          ? cue.comment
          : cue.label || cue.comment || 'Cue'
    })
  }
  const cueOutro = markedOutro
  if (cueOutro !== undefined && !sections.some((s) => s.startSec > cueOutro && s.kind !== 'outro'))
    outro = cueOutro
  const marked = anchors.length > 0
  for (const section of sections) {
    if (section.kind === 'intro' || section.kind === 'outro') continue
    const point = grid.at(section.startSec),
      speed = point && speedAt(point.bpm)
    if (!point || !speed) continue
    const length = input.duration * speed
    const anchor = {
      sec: section.startSec,
      roles: sectionPhraseRoles(section.kind),
      label: 'label' in section ? section.label : section.kind,
      automatic: true
    }
    anchors.push(anchor)
    if (point.start + 2 * length <= section.endSec + 0.001)
      anchors.push({ ...anchor, sec: point.start + length })
  }
  const sufficientCue = anchors.some(({ sec }) => {
    const point = grid.at(sec)
    if (!point) return false
    const speed = speedAt(point.bpm)
    if (!speed) return false
    const end = point.start + input.duration * speed
    return (
      end <= point.segmentEnd + 0.001 &&
      (outro ?? (input.seconds || Infinity)) - end >=
        Math.min(input.duration, (8 * 240) / input.projectBpm) * speed - 0.001
    )
  })
  if (input.indexed || (!sufficientCue && !sections.length)) {
    // Explore eight-bar phrase lines across an unmarked recording. Space the offered
    // options across the file rather than filling the menu with its first minute.
    const spans = grid.segments.flatMap((segment) => {
      const speed = speedAt(segment.bpm)
      if (!speed) return []
      const end = Math.min(segment.end, outro ?? Infinity)
      const count = Number.isFinite(end)
        ? Math.floor(
            (end - segment.first - input.duration * speed + 0.001) / (8 * segment.barSec)
          ) + 1
        : 1
      return count > 0 ? [{ segment, count }] : []
    })
    const total = spans.reduce((n, s) => n + s.count, 0)
    const count = input.indexed ? total : Math.min(total, 6)
    let base = 0,
      span = 0
    for (let i = 0; i < count; i++) {
      const index = count === 1 ? 0 : Math.round((i * (total - 1)) / (count - 1))
      while (index >= base + spans[span].count) base += spans[span++].count
      const { segment } = spans[span]
      anchors.push({
        sec: segment.first + (index - base) * 8 * segment.barSec,
        roles: {},
        label: '',
        automatic: true
      })
    }
  }
  const entries = vocalEntryBars(grid, input.vocalFrames)
  for (const sec of entries.values()) anchors.push({ sec, roles: {}, label: '', automatic: true })
  const strongestLow = sections.reduce((peak, s) => ('low' in s ? Math.max(peak, s.low) : peak), 0)
  const strongestEnergy = sections.reduce(
    (peak, s) => ('energy' in s ? Math.max(peak, s.energy) : peak),
    0
  )
  const byBar = new Map<number, PreparedPlacement>()
  for (const point of anchors) {
    const snapped = grid.at(point.sec)
    if (!snapped || byBar.has(snapped.bar)) continue
    const { start, bar, bpm, segmentEnd } = snapped
    const speed = speedAt(bpm)
    if (!speed) continue
    const length = input.duration * speed,
      end = start + length
    // Audition uses one playback rate. Do not promise alignment past a tempo/phase reset.
    if (length > 180 || end > segmentEnd + 0.001) continue
    const section = sections.find((s) => s.startSec <= start + 0.001 && start < s.endSec)
    if (point.automatic && outro !== undefined && start >= outro - 0.001) continue
    if (point.automatic && (section?.kind === 'intro' || section?.kind === 'outro')) continue
    // Score the entire selected span, including a section change under a long vocal.
    let carry = 1
    for (const s of sections) {
      const overlap = Math.min(end, s.endSec) - Math.max(start, s.startSec)
      if (overlap <= 0) continue
      const energy = 'energy' in s && strongestEnergy ? s.energy / strongestEnergy : 1
      const low = 'low' in s && strongestLow ? s.low / strongestLow : 1
      const role = sectionPhraseRoles(s.kind).backing
      const edge = role === 'intro' || role === 'outro'
      const penalty = edge
        ? 0.55
        : role === 'breakdown'
          ? 0.12 * (1 - energy)
          : role === 'build'
            ? 0.14
            : 0.12 * (1 - energy) + 0.12 * (1 - low)
      carry -= (overlap / length) * penalty * ('confidence' in s ? s.confidence : 1)
    }
    const base = input.vocal
      ? sectionFit(point.roles.vocal, input.source.backing)
      : sectionFit(
          input.repeated ? 'chorus' : input.source.vocal,
          point.roles.backing ?? (section && sectionPhraseRoles(section.kind).backing)
        )
    const fit = input.repeated ? (0.8 + (base ?? 0.8)) / 2 : base
    const remaining = input.seconds > 0 ? Math.max(0, (input.seconds - end) / speed) : undefined
    const continuation =
      remaining === undefined
        ? undefined
        : {
            remainingSec: remaining,
            bars: (Math.max(0, ((outro ?? input.seconds) - end) / speed) * input.projectBpm) / 240,
            until: outro === undefined ? ('end' as const) : ('outro' as const)
          }
    const lead = !marked && !sections.length && bar === 1 && anchors.length > 1 ? 0.92 : 1
    const room = continuation ? Math.min(1, continuation.bars / 8) : 1
    byBar.set(bar, {
      start,
      bar,
      label: point.label,
      vocalEntry:
        (entries.has(bar) &&
          section?.kind !== 'intro' &&
          section?.kind !== 'outro' &&
          (outro === undefined || start < outro)) ||
        undefined,
      bpm,
      speed,
      beatFactor: 2 ** Math.round(Math.log2(input.projectBpm / (bpm * speed))),
      sectionFit: fit,
      continuation,
      placementFit:
        (fit ?? ((input.vocal ? input.source.backing : input.source.vocal) ? 0.8 : 1)) *
        Math.max(0, carry) *
        lead *
        (0.55 + 0.45 * room)
    })
  }
  const placements = [...byBar.values()]
  if (placements.some((p) => p.vocalEntry))
    for (const p of placements) if (!p.vocalEntry) p.placementFit *= 0.92
  return {
    marked,
    placements: placements.sort((a, b) => b.placementFit - a.placementFit)
  }
}
