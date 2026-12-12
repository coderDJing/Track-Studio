import { mixEffects, type StudioMixSettings, type StudioJoin } from './studioMixPoints'
import { listPositionLocks, lockedMixSpans } from '@shared/mixtapePositionLocks'
import {
  readStudioTempoPreset,
  type MixtapeArrangementEntry,
  type MixtapeArrangementSnapshot
} from '@shared/mixtapeArrangement'
import {
  hasStudioSourceTailEdits,
  resolveStudioSourceWindow,
  type StudioSourceWindow
} from '@shared/mixtapeStudioSourceWindow'
import {
  isStudioInitialEnvelopeField,
  studioInitialEnvelopeFields,
  studioInitialEnvelopeKey,
  type StudioInitialAutomation,
  type StudioInitialEnvelopeKeys
} from '@shared/mixtapeStudioInitialAutomation'
import { readMixtapeGlobalTempoSnapshot } from './mixtapeGlobalTempoState'
import { createMixtapeMasterGrid, sampleMixtapeMasterGridBpmAtSec } from './mixtapeMasterGrid'
import { normalizeSongHotCues } from '@shared/hotCues'
import { resolveSongCueTimelineSec } from '@shared/songCueTimeBasis'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { planInitialFx } from '@shared/mixtapeStudioInitialFx'
import { keepMixFade, mixLanes, buildMixEnvelope } from './studioMixStyle'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createTrackTimeMap } from './trackTimeMapFactory'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import type { TransitionPair } from './transitionPresets'
import type { MixtapeBpmPoint, MixtapeTrack } from './types'

export type CueBoundary = number | 'start' | 'end'
export type MixtapeCueOverlapSettings = {
  startCue: CueBoundary
  endCue: CueBoundary
  bpm: number
  mix?: StudioMixSettings
}
export type MixtapeCueOverlapRow = {
  id: string
  title: string
  startSec: number
  previousStartSec?: number
  join?: StudioJoin
  keepReason?: 'anchor' | 'edit' | 'lane' | 'stems'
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

const MIN_STUDIO_TRANSITION_SECONDS = 0.01

const resolveCueSourceSec = (
  track: MixtapeTrack,
  boundary: CueBoundary
): { found: boolean; sourceSec: number } => {
  if (!isCueBoundarySlot(boundary)) return { found: false, sourceSec: 0 }
  const cue = normalizeSongHotCues(track.hotCues).find((item) => item.slot === boundary)
  if (!cue) return { found: false, sourceSec: 0 }
  const timelineSec = resolveSongCueTimelineSec(cue.sec, cue, track.timeBasisOffsetMs) ?? 0
  const sourceSec = Math.max(
    0,
    timelineSec - Math.max(0, Number(track.timeBasisOffsetMs) || 0) / 1000
  )
  return { found: true, sourceSec }
}

const resolveTargetStudioWindow = (params: {
  track: MixtapeTrack
  isLockedTrack: boolean
  startCue: CueBoundary
  protectedIds: ReadonlySet<string>
  isStudio: boolean
}): StudioSourceWindow | undefined => {
  const { track, isLockedTrack, startCue, protectedIds, isStudio } = params
  if (!isStudio || isLockedTrack) return track.studioSourceWindow
  if (!track.studioSourceWindow) return undefined
  const isProtected = protectedIds.has(track.id)
  if (!isProtected && !hasStudioSourceTailEdits(track)) return undefined
  const windowStartSec = track.studioSourceWindow.startSec
  if (windowStartSec <= 0) return undefined
  if (startCue === 'start' && !isProtected) return undefined
  const startTarget = resolveCueSourceSec(track, startCue)
  if (startTarget.found && startTarget.sourceSec < windowStartSec - 0.0001) return undefined
  return { startSec: windowStartSec }
}

export const buildStudioArrangementEntries = (params: {
  mixWindows?: Map<string, StudioSourceWindow | undefined>
  mix?: StudioMixSettings
  tracks: MixtapeTrack[]
  rows: MixtapeCueOverlapRow[]
  bpm: number
  hasLocks: boolean
  bpmEnvelope: MixtapeBpmPoint[]
  gridPhaseOffsetSec: number
  startCue: CueBoundary
  protectedIds: ReadonlySet<string>
}): MixtapeArrangementEntry[] => {
  const { tracks, rows, bpm, hasLocks, bpmEnvelope, gridPhaseOffsetSec, startCue, protectedIds } =
    params
  const masterGrid = createMixtapeMasterGrid({
    points: bpmEnvelope,
    phaseOffsetSec: gridPhaseOffsetSec,
    fallbackBpm: bpmEnvelope[0]?.bpm ?? bpm
  })
  const beatClock = { beatAt: masterGrid.mapSecToBeats, timeAt: masterGrid.mapBeatsToSec }
  const clips = tracks.map((original, index) => {
    const row = rows[index]
    const isLockedTrack = Boolean(row.keepIn || row.keepOut)
    const targetWindow = params.mixWindows
      ? params.mixWindows.get(original.id)
      : resolveTargetStudioWindow({
          track: original,
          isLockedTrack,
          startCue,
          protectedIds,
          isStudio: true
        })
    const windowChanged =
      !isLockedTrack &&
      JSON.stringify(original.studioSourceWindow ?? null) !== JSON.stringify(targetWindow ?? null)
    const hadTailEdits = hasStudioSourceTailEdits(original)
    const workingKeys: StudioInitialEnvelopeKeys = { ...original.studioInitialEnvelopeKeys }
    const workingTrack: MixtapeTrack = {
      ...original,
      bpm: hasLocks ? original.bpm : bpm,
      startSec: row.startSec,
      studioSourceWindow: targetWindow
    }
    if (!isLockedTrack && (!hadTailEdits || windowChanged)) {
      for (const field of studioInitialEnvelopeFields) {
        const generatedKey = original.studioInitialEnvelopeKeys?.[field]
        if (
          generatedKey !== undefined &&
          studioInitialEnvelopeKey(original[field]) === generatedKey
        ) {
          delete workingTrack[field]
          delete workingKeys[field]
        }
      }
    }
    return {
      original,
      workingTrack,
      workingKeys,
      targetWindow,
      windowChanged,
      isLockedTrack,
      startSec: row.startSec,
      clipDuration: Math.min(row.durationSec, workingTrack.mixOutSec ?? Infinity),
      canInitialize: !isLockedTrack && !workingTrack.fileMissing && !hadTailEdits
    }
  })

  for (let index = 1; index < clips.length; index += 1) {
    const outgoing = clips[index - 1]
    const incoming = clips[index]
    if (outgoing.workingTrack.fileMissing || incoming.workingTrack.fileMissing) continue
    const start = Math.max(outgoing.startSec, incoming.startSec)
    const end = Math.min(
      outgoing.startSec + outgoing.clipDuration,
      incoming.startSec + incoming.clipDuration
    )
    if (end - start < MIN_STUDIO_TRANSITION_SECONDS) continue
    if (params.mixWindows && rows[index].keepReason) {
      keepMixFade(
        outgoing,
        start,
        end,
        (incoming.original.startSec ?? 0) - (outgoing.original.startSec ?? 0)
      )
      keepMixFade(incoming, start, end, 0)
      continue
    }
    const pivot = beatClock.timeAt((beatClock.beatAt(start) + beatClock.beatAt(end)) / 2)
    const target: TransitionPair = {
      start,
      end,
      overlap: { start, end },
      outgoing: outgoing.original.id,
      incoming: incoming.original.id,
      pivot,
      fadeStart: start,
      fadeEnd: end,
      beatClock
    }
    const mix = rows[index].join ? params.mix : undefined
    for (const lane of mixLanes(mix?.style, mix?.personal)) {
      const side = lane.side === 'outgoing' ? outgoing : incoming
      if (!side.canInitialize) continue
      const { field, after } = buildMixEnvelope({
        lane,
        track: side.workingTrack,
        startSec: side.startSec,
        duration: side.clipDuration,
        target
      })
      if (!isStudioInitialEnvelopeField(field)) continue
      if (after.length > 0) {
        side.workingTrack[field] = after
        side.workingKeys[field] = studioInitialEnvelopeKey(after)
      } else {
        delete side.workingTrack[field]
        delete side.workingKeys[field]
      }
    }
  }

  return clips.map((clip, index): MixtapeArrangementEntry => {
    const incoming = rows[index + 1]
    const initialFx =
      params.mix && incoming?.join && clip.canInitialize && clips[index + 1].canInitialize
        ? planInitialFx(clip.original, incoming.id, mixEffects(params.mix))
        : undefined
    const initialAutomation: StudioInitialAutomation = {}
    if (!clip.isLockedTrack) {
      for (const field of studioInitialEnvelopeFields) {
        const beforePoints = clip.original[field] ?? []
        const afterPoints = clip.workingTrack[field] ?? []
        const beforeKey = clip.original.studioInitialEnvelopeKeys?.[field] ?? null
        const afterKey = clip.workingKeys[field] ?? null
        if (
          studioInitialEnvelopeKey(beforePoints) !== studioInitialEnvelopeKey(afterPoints) ||
          beforeKey !== afterKey
        ) {
          initialAutomation[field] = {
            before: beforePoints.map((point) => ({ ...point })),
            after: afterPoints.map((point) => ({ ...point })),
            afterKey
          }
        }
      }
    }
    return {
      itemId: clip.original.id,
      startSec: clip.startSec,
      ...(initialFx && { initialFx }),
      ...(clip.windowChanged ? { studioSourceWindow: clip.targetWindow ?? null } : {}),
      ...(Object.keys(initialAutomation).length > 0 ? { initialAutomation } : {})
    }
  })
}

export const buildMixtapeCueOverlapPlan = (params: {
  tracks: MixtapeTrack[]
  settings: MixtapeCueOverlapSettings
  resolveSourceDuration: (track: MixtapeTrack) => number
  studio?: boolean
  protectedIds?: ReadonlySet<string>
}): MixtapeCueOverlapPlan => {
  const { settings, protectedIds = new Set<string>() } = params
  const isStudio =
    params.studio ??
    params.tracks.some((track) =>
      Boolean(track.studioSourceWindow || track.studioInitialEnvelopeKeys)
    )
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
      const isLockedTrack = keepIn || keepOut
      const targetWindow = resolveTargetStudioWindow({
        track,
        isLockedTrack,
        startCue: settings.startCue,
        protectedIds,
        isStudio
      })
      const points = [
        { sec: 0, bpm },
        { sec: Math.max(1, sourceDurationSec), bpm }
      ]
      const previewClock = hasLocks
        ? clock
        : {
            bpmEnvelope: [
              { sec: 0, bpm },
              { sec: Math.max(1, startSec + sourceDurationSec * 4), bpm }
            ],
            gridPhaseOffsetSec: 0
          }
      const effectiveTrack: MixtapeTrack = {
        ...track,
        bpm: hasLocks ? track.bpm : bpm,
        startSec,
        studioSourceWindow: targetWindow
      }
      const usePreviewMasterClock = hasLocks || Boolean(targetWindow)
      const basis = buildTrackRuntimeTempoSnapshot({
        track: effectiveTrack,
        sourceDurationSec,
        ...(usePreviewMasterClock ? { previewClock } : { rawPoints: points })
      })
      const input = usePreviewMasterClock
        ? basis.timeMapInput
        : {
            ...basis.timeMapInput,
            mappingMode: 'masterGrid' as const,
            trackStartSec: 0,
            masterGridPoints: points,
            masterGridPhaseOffsetSec: 0,
            masterGridFallbackBpm: bpm
          }
      const timeMap = usePreviewMasterClock ? basis.timeMap : createTrackTimeMap(input)
      if (keepIn && keepOut) {
        row.durationSec = timeMap.durationSec
        row.outSec = timeMap.durationSec
        return row
      }
      const activeWindow = resolveStudioSourceWindow(targetWindow, sourceDurationSec)
      const baseMap = createTrackTimeMap({
        ...input,
        localCuts: undefined,
        loopSegments: undefined,
        loopSegment: undefined
      })
      const sections = buildMixtapeTrackLoopSections(
        baseMap.durationSec,
        track.loopSegments ?? track.loopSegment,
        input.localCuts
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
        if (
          isLockedTrack &&
          (sourceSec < activeWindow.startSec - 0.0001 || sourceSec > activeWindow.endSec + 0.0001)
        ) {
          row.error = 'lockedConflict'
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
  const valid = !unchanged && settingsValid && rows.length >= 2 && rows.every((row) => !row.error)
  const bpmEnvelope: MixtapeBpmPoint[] = hasLocks
    ? clock.bpmEnvelope
    : [
        { sec: 0, bpm },
        { sec: duration, bpm }
      ]
  const bpmEnvelopeDurationSec = hasLocks ? clock.bpmEnvelopeDurationSec : duration
  const gridPhaseOffsetSec = hasLocks ? clock.gridPhaseOffsetSec || 0 : 0
  const entries =
    isStudio && valid
      ? buildStudioArrangementEntries({
          tracks,
          rows,
          bpm,
          hasLocks,
          bpmEnvelope,
          gridPhaseOffsetSec,
          startCue: settings.startCue,
          protectedIds
        })
      : rows.map((row) => ({ itemId: row.id, startSec: row.startSec }))
  return {
    trackCount: params.tracks.length,
    rows,
    hasLocks,
    unchanged,
    durationSec: duration,
    valid,
    missingStartCount: rows.filter((row) => row.missingStart).length,
    missingEndCount: rows.filter((row) => row.missingEnd).length,
    snapshot: {
      entries,
      bpmEnvelope,
      bpmEnvelopeDurationSec,
      gridPhaseOffsetSec,
      ...(params.studio === true && !hasLocks
        ? { studioTempo: readStudioTempoPreset({ mode: 'fixed', bpm }) ?? null }
        : {})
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
