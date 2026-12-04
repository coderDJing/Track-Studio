import { listPositionLocks, lockedMixSpans } from '@shared/mixtapePositionLocks'
import { readMixtapeGlobalTempoSnapshot } from './mixtapeGlobalTempoState'
import { sampleMixtapeMasterGridBpmAtSec } from './mixtapeMasterGrid'
import { normalizeSongHotCues } from '@shared/hotCues'
import { resolveSongCueTimelineSec } from '@shared/songCueTimeBasis'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import type { MixtapeArrangementSnapshot } from '@shared/mixtapeArrangement'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createTrackTimeMap } from './trackTimeMapFactory'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import type { MixtapeTrack } from './types'

export type CueBoundary = number | 'start' | 'end'
export type MixtapeCueOverlapSettings = { startCue: CueBoundary; endCue: CueBoundary; bpm: number }
export type MixtapeCueOverlapRow = {
  id: string
  title: string
  startSec: number
  previousStartSec?: number
  durationSec: number
  inSec: number
  outSec: number
  missingStart: boolean
  missingEnd: boolean
  keepIn?: boolean
  keepOut?: boolean
  error: 'lockedConflict' | 'duration' | 'grid' | 'cueOrder' | 'negativeStart' | null
}
export type MixtapeCueOverlapPlan = {
  trackCount: number
  rows: MixtapeCueOverlapRow[]
  hasLocks: boolean
  unchanged: boolean
  durationSec: number
  valid: boolean
  missingStartCount: number
  missingEndCount: number
  snapshot: MixtapeArrangementSnapshot
}

export const isCueBoundarySlot = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 0 && Number(value) < 8

export const buildMixtapeCueOverlapPlan = (params: {
  tracks: MixtapeTrack[]
  settings: MixtapeCueOverlapSettings
  resolveSourceDuration: (track: MixtapeTrack) => number
}): MixtapeCueOverlapPlan => {
  const { settings } = params
  const bpm = Number(settings.bpm)
  const settingsValid =
    Number.isFinite(bpm) &&
    bpm > 1 &&
    bpm <= 999 &&
    (settings.startCue === 'start' || isCueBoundarySlot(settings.startCue)) &&
    (settings.endCue === 'end' || isCueBoundarySlot(settings.endCue)) &&
    !(isCueBoundarySlot(settings.startCue) && settings.startCue === settings.endCue)
  const ordered = params.tracks
    .map((track, index) => ({ track, index }))
    .sort(
      (a, b) =>
        (Number(a.track.mixOrder) || a.index + 1) - (Number(b.track.mixOrder) || b.index + 1)
    )
  const hasLocks = listPositionLocks(params.tracks).length > 0
  const clock = readMixtapeGlobalTempoSnapshot()
  const round = (sec: number) => Number(sec.toFixed(4))
  const measure = (track: MixtapeTrack, startSec: number, keepIn = false, keepOut = false) => {
    const sourceDurationSec = params.resolveSourceDuration(track)
    const sourceBpm = Number(track.gridBaseBpm ?? track.originalBpm ?? track.bpm)
    const row: MixtapeCueOverlapRow = {
      id: track.id,
      title: track.title,
      startSec,
      previousStartSec: hasLocks ? Number(track.startSec) || 0 : undefined,
      keepIn,
      keepOut,
      durationSec: 0,
      inSec: 0,
      outSec: 0,
      missingStart: false,
      missingEnd: false,
      error: null
    }
    if (!Number.isFinite(sourceDurationSec) || sourceDurationSec <= 0) row.error = 'duration'
    else if (
      !Number.isFinite(sourceBpm) ||
      sourceBpm <= 1 ||
      !normalizeSongBeatGridMapV2(track.beatGridMap, { allowSingleClip: true })
    )
      row.error = 'grid'
    else {
      // 普通对齐按目标速度预览；锁定工程沿用播放所用的整条主速度曲线。
      const points = [
        { sec: 0, bpm },
        { sec: Math.max(1, sourceDurationSec), bpm }
      ]
      const basis = buildTrackRuntimeTempoSnapshot({
        track: { ...track, bpm: hasLocks ? track.bpm : bpm, startSec },
        sourceDurationSec,
        ...(hasLocks ? { previewClock: clock } : { rawPoints: points })
      })
      const input = hasLocks
        ? basis.timeMapInput
        : {
            ...basis.timeMapInput,
            mappingMode: 'masterGrid' as const,
            trackStartSec: 0,
            masterGridPoints: points,
            masterGridPhaseOffsetSec: 0,
            masterGridFallbackBpm: bpm
          }
      const timeMap = hasLocks ? basis.timeMap : createTrackTimeMap(input)
      if (keepIn && keepOut) {
        row.durationSec = timeMap.durationSec
        row.outSec = timeMap.durationSec
        return row
      }
      const baseMap = createTrackTimeMap({
        ...input,
        loopSegments: undefined,
        loopSegment: undefined
      })
      const sections = buildMixtapeTrackLoopSections(
        baseMap.durationSec,
        track.loopSegments ?? track.loopSegment
      )
      const cues = normalizeSongHotCues(track.hotCues)
      const snapPoint = (map: typeof timeMap, sec: number) => {
        const line = map.resolveNearestGridLine(sec, Number.POSITIVE_INFINITY)
        if (!line) return sec
        // 音频边界可能位于两拍之间，最近一拍也可能刚好落在文件范围外。
        // 保留该虚拟拍点（没有裁切/移动音频），通过工程起点对齐真实拍线。
        const beatSec =
          60 /
          (hasLocks
            ? sampleMixtapeMasterGridBpmAtSec(clock.bpmEnvelope, startSec + line.sec, basis.baseBpm)
            : bpm)
        return Number((line.sec + Math.round((sec - line.sec) / beatSec) * beatSec).toFixed(4))
      }
      const resolveCue = (boundary: CueBoundary, end: boolean) => {
        const cue = isCueBoundarySlot(boundary)
          ? cues.find((item) => item.slot === boundary)
          : undefined
        if (!cue)
          return {
            sec: snapPoint(timeMap, end ? timeMap.durationSec : 0),
            missing: typeof boundary === 'number'
          }
        const timelineSec = resolveSongCueTimelineSec(cue.sec, cue, track.timeBasisOffsetMs) ?? 0
        const sourceSec = Math.max(
          0,
          timelineSec - Math.max(0, Number(track.timeBasisOffsetMs) || 0) / 1000
        )
        if (sourceSec > sourceDurationSec + 0.0001) {
          row.error = 'cueOrder'
          return { sec: 0, missing: false }
        }
        // 先在未展开 Loop 的拍线上吸附，再选择首/末次出现的位置。
        const baseSec = snapPoint(baseMap, baseMap.mapSourceToLocal(sourceSec))
        const occurrences = sections.flatMap((section, index) => {
          const finalEnd =
            index === sections.length - 1 && Math.abs(baseSec - baseMap.durationSec) <= 0.0001
          return baseSec >= section.baseStartSec - 0.0001 &&
            (baseSec < section.baseEndSec - 0.0001 || finalEnd)
            ? [section.displayStartSec + baseSec - section.baseStartSec]
            : []
        })
        return {
          sec:
            (end ? occurrences.at(-1) : occurrences[0]) ??
            (baseSec < 0 ? baseSec : timeMap.durationSec + baseSec - baseMap.durationSec),
          missing: false
        }
      }
      const start = keepIn ? { sec: 0, missing: false } : resolveCue(settings.startCue, false),
        end = keepOut
          ? { sec: timeMap.durationSec, missing: false }
          : resolveCue(settings.endCue, true)
      row.inSec = start.sec
      row.outSec = end.sec
      row.durationSec = timeMap.durationSec
      row.missingStart = start.missing
      row.missingEnd = end.missing
      if (!keepIn && !keepOut && end.sec <= start.sec + 0.0001) row.error = 'cueOrder'
    }
    return row
  }
  const tracks = ordered.map(({ track }) => track)
  const starts = tracks.map((track) => Math.max(0, Number(track.startSec) || 0))
  const rows: MixtapeCueOverlapRow[] = []
  let unchanged = false
  if (settingsValid && !hasLocks) {
    for (const [index, track] of tracks.entries()) {
      const row = measure(track, 0),
        previous = rows.at(-1)
      row.startSec = round(
        previous ? previous.startSec + previous.outSec - row.inSec : starts[index]
      )
      if (row.startSec < 0 && !row.error) row.error = 'negativeStart'
      rows.push(row)
    }
  } else if (settingsValid && clock.bpmEnvelope.length >= 2) {
    const original = tracks.map((track, i) => measure(track, starts[i], true, true))
    const spans = lockedMixSpans(
      tracks.map((track, i) => ({
        ...track,
        start: starts[i],
        end: starts[i] + original[i].durationSec
      }))
    )
    // Internal edges and all songs audible in the handoff remain at their original positions.
    const internal = new Set<number>()
    for (const span of spans) for (let i = span.first + 1; i <= span.last; i++) internal.add(i)
    const fixed = (i: number) => internal.has(i) || internal.has(i + 1)
    const measureAt = (i: number, sec: number) =>
      measure(tracks[i], sec, internal.has(i), internal.has(i + 1))
    rows.push(...tracks.map((_, i) => measureAt(i, starts[i])))
    const align = (i: number, edge: 'inSec' | 'outSec', target: number) => {
      // On a tempo ramp the Cue's local time depends on the proposed track start.
      // Bracket the global Cue and solve to the same 0.1 ms precision as persisted positions.
      let lo = 0,
        hi = Math.max(1, target + 1, starts[i])
      const at = (sec: number) => {
        const row = measureAt(i, round(sec))
        return { row, delta: row.startSec + row[edge] - target }
      }
      const left = at(lo)
      let right = at(hi)
      if (left.delta > 0.00015) {
        left.row.error ||= 'negativeStart'
        return left.row
      }
      while (right.delta < 0 && hi < Math.max(target + 86400, starts[i] + 86400)) {
        hi *= 2
        right = at(hi)
      }
      let best = Math.abs(left.delta) < Math.abs(right.delta) ? left : right
      for (let n = 0; n < 40 && hi - lo > 0.00005 && Math.abs(best.delta) > 0.00008; n++) {
        const mid = n === 0 ? Math.max(lo, Math.min(hi, target - rows[i][edge])) : (lo + hi) / 2,
          sample = at(mid)
        if (Math.abs(sample.delta) < Math.abs(best.delta)) best = sample
        if (sample.delta < 0) lo = mid
        else hi = mid
      }
      if (Math.abs(best.delta) > 0.0002) best.row.error ||= 'lockedConflict'
      return best.row
    }
    const anchor = rows.findIndex((_, i) => fixed(i))
    for (let i = anchor - 1; i >= 0; i--)
      rows[i] = align(i, 'outSec', rows[i + 1].startSec + rows[i + 1].inSec)
    for (let i = anchor + 1; i < rows.length; i++) {
      if (internal.has(i)) continue
      const target = rows[i - 1].startSec + rows[i - 1].outSec
      if (!fixed(i)) rows[i] = align(i, 'inSec', target)
      else if (Math.abs(rows[i].startSec + rows[i].inSec - target) > 0.0002)
        rows[i].error ||= 'lockedConflict'
    }
    for (const [i, row] of rows.entries()) {
      if (
        !fixed(i) &&
        spans.some(
          (s) =>
            s.end > s.start &&
            row.startSec < s.end - 0.0001 &&
            row.startSec + row.durationSec > s.start + 0.0001
        )
      )
        row.error ||= 'lockedConflict'
    }
    unchanged = rows.every((row, i) => Math.abs(row.startSec - starts[i]) < 0.0001)
  }
  const duration = Number(
    Math.max(1, ...rows.map((row) => row.startSec + row.durationSec)).toFixed(4)
  )
  return {
    trackCount: params.tracks.length,
    rows,
    hasLocks,
    unchanged,
    durationSec: duration,
    valid: !unchanged && settingsValid && rows.length >= 2 && rows.every((row) => !row.error),
    missingStartCount: rows.filter((row) => row.missingStart).length,
    missingEndCount: rows.filter((row) => row.missingEnd).length,
    snapshot: {
      entries: rows.map((row) => ({ itemId: row.id, startSec: row.startSec })),
      bpmEnvelope: hasLocks
        ? clock.bpmEnvelope
        : [
            { sec: 0, bpm },
            { sec: duration, bpm }
          ],
      bpmEnvelopeDurationSec: hasLocks ? clock.bpmEnvelopeDurationSec : duration,
      gridPhaseOffsetSec: hasLocks ? clock.gridPhaseOffsetSec || 0 : 0
    }
  }
}

export const formatCueOverlapTime = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export const formatCueOverlapPointTime = (seconds: number) => {
  const totalMs = Math.round(Math.abs(seconds) * 1000)
  const totalSec = Math.floor(totalMs / 1000)
  return `${seconds < 0 && totalMs > 0 ? '−' : ''}${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}.${String(totalMs % 1000).padStart(3, '0')}`
}
