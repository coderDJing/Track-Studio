import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  normalizeMixEnvelopePoints,
  sampleMixEnvelopeAtSec
} from './gainEnvelope'
import { cloneEnvelope } from './gainEnvelopeEditing'
import { hasStudioStemAssets } from './mixtapeStudioStem'
import { studioTrackPhrases } from './studioTrackPhrases'
import { commitWindowPoints, curveWindows } from './transitionCurveWindow'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeEnvelopeParamId, MixtapeGainPoint, MixtapeTrack } from './types'

const CLASH_PHRASE_KINDS = new Set(['drop', 'lift', 'body', 'groove', 'bridge'])
const MIN_CLASH_SPAN_SEC = 0.75
const RAMP_SEC = 0.25

export type TransitionClashInterval = {
  startSec: number
  endSec: number
  outgoingLabel: string
  incomingLabel: string
}

export type TransitionClashSummary = {
  intervals: TransitionClashInterval[]
  totalSec: number
  outgoingLabel: string
  incomingLabel: string
  hasStems: boolean
  resolved: boolean
  resolvedBy?: 'stem' | 'eq'
}

export type ClashResolveMode = 'vocalStem' | 'midCarve' | 'bassSwap'

export type TransitionBassClashSummary = {
  spanSec: number
  hasStems: boolean
  resolved: boolean
  resolvedBy?: 'stem' | 'eq'
}

const MIN_BASS_CLASH_SPAN_SEC = 2.0

function mergeIntervals(intervals: TransitionClashInterval[]): TransitionClashInterval[] {
  if (!intervals.length) return []
  const sorted = [...intervals].sort((a, b) => a.startSec - b.startSec)
  const merged: TransitionClashInterval[] = [{ ...sorted[0] }]
  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i]
    const last = merged[merged.length - 1]
    if (next.startSec <= last.endSec + 0.05) {
      last.endSec = Math.max(last.endSec, next.endSec)
    } else {
      merged.push({ ...next })
    }
  }
  return merged
}

function isEnvelopeDuckedInIntervals(
  track: MixtapeTrack,
  originSec: number,
  durationSec: number,
  param: MixtapeEnvelopeParamId,
  intervals: TransitionClashInterval[],
  thresholdGain: number
): boolean {
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
  const raw = track[field]
  if (!raw?.length || !(durationSec > 0)) return false
  const normalized = normalizeMixEnvelopePoints(param, raw, durationSec)
  let checked = 0
  let ducked = 0
  for (const span of intervals) {
    const samples = Math.max(3, Math.ceil((span.endSec - span.startSec) / 0.5))
    for (let i = 0; i < samples; i++) {
      const t = span.startSec + ((i + 0.5) / samples) * (span.endSec - span.startSec)
      const localSec = Math.max(0, Math.min(durationSec, t - originSec))
      checked++
      if (sampleMixEnvelopeAtSec(param, normalized, localSec) <= thresholdGain) {
        ducked++
      }
    }
  }
  return checked > 0 && ducked / checked >= 0.7
}

export function detectTransitionClash(
  row: TransitionDirectoryRow,
  sourceDurationOf: (track: MixtapeTrack) => number,
  durationOf: (track: MixtapeTrack) => number
): TransitionClashSummary | null {
  if (row.items.length !== 2 || !(row.end > row.start)) return null
  const [outgoingItem, incomingItem] = row.items
  const outPhrases = studioTrackPhrases(
    outgoingItem.track,
    sourceDurationOf(outgoingItem.track)
  ).filter((p) => CLASH_PHRASE_KINDS.has(p.kind))
  const inPhrases = studioTrackPhrases(
    incomingItem.track,
    sourceDurationOf(incomingItem.track)
  ).filter((p) => CLASH_PHRASE_KINDS.has(p.kind))

  if (!outPhrases.length || !inPhrases.length) return null

  const rawIntervals: TransitionClashInterval[] = []
  for (const outP of outPhrases) {
    const outStart = Math.max(row.start, outgoingItem.startSec + outP.start)
    const outEnd = Math.min(row.end, outgoingItem.startSec + outP.end)
    if (outEnd <= outStart + 0.05) continue
    for (const inP of inPhrases) {
      const inStart = Math.max(row.start, incomingItem.startSec + inP.start)
      const inEnd = Math.min(row.end, incomingItem.startSec + inP.end)
      const startSec = Math.max(outStart, inStart)
      const endSec = Math.min(outEnd, inEnd)
      if (endSec > startSec + 0.05) {
        rawIntervals.push({
          startSec,
          endSec,
          outgoingLabel: outP.label,
          incomingLabel: inP.label
        })
      }
    }
  }

  const intervals = mergeIntervals(rawIntervals)
  const totalSec = intervals.reduce((acc, s) => acc + (s.endSec - s.startSec), 0)
  if (totalSec < MIN_CLASH_SPAN_SEC) return null

  const outDur = durationOf(outgoingItem.track)
  const inDur = durationOf(incomingItem.track)
  const hasStems =
    hasStudioStemAssets(outgoingItem.track) && hasStudioStemAssets(incomingItem.track)

  const stemResolved =
    hasStems &&
    (isEnvelopeDuckedInIntervals(
      outgoingItem.track,
      outgoingItem.startSec,
      outDur,
      'vocal',
      intervals,
      0.25
    ) ||
      isEnvelopeDuckedInIntervals(
        incomingItem.track,
        incomingItem.startSec,
        inDur,
        'vocal',
        intervals,
        0.25
      ))

  const eqResolved =
    !stemResolved &&
    (isEnvelopeDuckedInIntervals(
      outgoingItem.track,
      outgoingItem.startSec,
      outDur,
      'mid',
      intervals,
      0.42
    ) ||
      isEnvelopeDuckedInIntervals(
        incomingItem.track,
        incomingItem.startSec,
        inDur,
        'mid',
        intervals,
        0.42
      ) ||
      isEnvelopeDuckedInIntervals(
        outgoingItem.track,
        outgoingItem.startSec,
        outDur,
        'volume',
        intervals,
        0.2
      ) ||
      isEnvelopeDuckedInIntervals(
        incomingItem.track,
        incomingItem.startSec,
        inDur,
        'volume',
        intervals,
        0.2
      ))

  return {
    intervals,
    totalSec: Number(totalSec.toFixed(2)),
    outgoingLabel: intervals[0].outgoingLabel,
    incomingLabel: intervals[0].incomingLabel,
    hasStems,
    resolved: stemResolved || eqResolved,
    resolvedBy: stemResolved ? 'stem' : eqResolved ? 'eq' : undefined
  }
}

export function detectTransitionBassClash(
  row: TransitionDirectoryRow,
  durationOf: (track: MixtapeTrack) => number
): TransitionBassClashSummary | null {
  if (row.items.length !== 2) return null
  const spanSec = row.end - row.start
  if (!(spanSec >= MIN_BASS_CLASH_SPAN_SEC)) return null
  const [outgoingItem, incomingItem] = row.items
  const outDur = durationOf(outgoingItem.track)
  const inDur = durationOf(incomingItem.track)
  if (!(outDur > 0) || !(inDur > 0)) return null

  const hasStems =
    hasStudioStemAssets(outgoingItem.track) && hasStudioStemAssets(incomingItem.track)
  const samples = Math.max(5, Math.ceil(spanSec / 0.5))
  const outLow = normalizeMixEnvelopePoints('low', outgoingItem.track.lowEnvelope, outDur)
  const inLow = normalizeMixEnvelopePoints('low', incomingItem.track.lowEnvelope, inDur)
  const outVol = normalizeMixEnvelopePoints('volume', outgoingItem.track.gainEnvelope, outDur)
  const inVol = normalizeMixEnvelopePoints('volume', incomingItem.track.gainEnvelope, inDur)
  const outBass = hasStems
    ? normalizeMixEnvelopePoints('bass', outgoingItem.track.bassEnvelope, outDur)
    : null
  const inBass = hasStems
    ? normalizeMixEnvelopePoints('bass', incomingItem.track.bassEnvelope, inDur)
    : null

  let eqSeparated = 0
  let stemSeparated = 0
  for (let i = 0; i < samples; i += 1) {
    const t = row.start + ((i + 0.5) / samples) * spanSec
    const outLocal = Math.max(0, Math.min(outDur, t - outgoingItem.startSec))
    const inLocal = Math.max(0, Math.min(inDur, t - incomingItem.startSec))
    if (
      outBass &&
      inBass &&
      (sampleMixEnvelopeAtSec('bass', outBass, outLocal) <= 0.3 ||
        sampleMixEnvelopeAtSec('bass', inBass, inLocal) <= 0.3)
    ) {
      stemSeparated += 1
    }
    if (
      sampleMixEnvelopeAtSec('low', outLow, outLocal) <= 0.4 ||
      sampleMixEnvelopeAtSec('low', inLow, inLocal) <= 0.4 ||
      sampleMixEnvelopeAtSec('volume', outVol, outLocal) <= 0.25 ||
      sampleMixEnvelopeAtSec('volume', inVol, inLocal) <= 0.25
    ) {
      eqSeparated += 1
    }
  }
  const stemResolved = hasStems && stemSeparated / samples >= 0.45
  const eqResolved = !stemResolved && eqSeparated / samples >= 0.45
  return {
    spanSec: Number(spanSec.toFixed(2)),
    hasStems,
    resolved: stemResolved || eqResolved,
    resolvedBy: stemResolved ? 'stem' : eqResolved ? 'eq' : undefined
  }
}

export function buildTransitionBassSwapChanges(input: {
  row: TransitionDirectoryRow
  durationOf: (track: MixtapeTrack) => number
}): AutomationChange[] {
  const { row, durationOf } = input
  if (row.items.length !== 2 || !(row.end > row.start)) return []
  const [outgoingItem, incomingItem] = row.items
  const hasStems =
    hasStudioStemAssets(outgoingItem.track) && hasStudioStemAssets(incomingItem.track)
  const param: 'bass' | 'low' = hasStems ? 'bass' : 'low'
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
  const changes: AutomationChange[] = []
  const cutGain = 0.0001
  const midGlobal = (row.start + row.end) / 2

  for (const [sideIndex, item] of [outgoingItem, incomingItem].entries()) {
    const track = item.track
    const duration = durationOf(track)
    if (!(duration > 0)) continue
    const before = cloneEnvelope(track[field] ?? [])
    let current = normalizeMixEnvelopePoints(param, before, duration)
    const windows = curveWindows(
      track,
      item.startSec,
      duration,
      { start: row.start, end: row.end },
      track.studioCuts
    )
    for (const w of windows) {
      const length = w.end - w.start
      if (!(length > 0.1)) continue
      const midLocal = Math.max(
        w.start + length * 0.15,
        Math.min(w.end - length * 0.15, w.start + (midGlobal - w.begin))
      )
      const ramp = Math.min(RAMP_SEC, length * 0.15)
      const isOutgoing = sideIndex === 0
      const inside: MixtapeGainPoint[] = isOutgoing
        ? [
            {
              sec: Number(w.start.toFixed(4)),
              gain: sampleMixEnvelopeAtSec(param, current, w.start)
            },
            { sec: Number(Math.max(w.start, midLocal - ramp).toFixed(4)), gain: 1 },
            { sec: Number(Math.min(w.end, midLocal + ramp).toFixed(4)), gain: cutGain },
            { sec: Number(w.end.toFixed(4)), gain: cutGain }
          ]
        : [
            { sec: Number(w.start.toFixed(4)), gain: cutGain },
            { sec: Number(Math.max(w.start, midLocal - ramp).toFixed(4)), gain: cutGain },
            { sec: Number(Math.min(w.end, midLocal + ramp).toFixed(4)), gain: 1 },
            { sec: Number(w.end.toFixed(4)), gain: sampleMixEnvelopeAtSec(param, current, w.end) }
          ]
      current = commitWindowPoints(param, current, w, inside, duration)
    }
    if (JSON.stringify(before) !== JSON.stringify(current)) {
      changes.push({ id: track.id, field, before, after: current })
    }
  }
  return changes
}

export function buildTransitionClashResolutionChanges(input: {
  row: TransitionDirectoryRow
  clash: TransitionClashSummary
  mode: ClashResolveMode
  side?: 'outgoing' | 'incoming'
  durationOf: (track: MixtapeTrack) => number
}): AutomationChange[] {
  const { row, clash, mode, side = 'outgoing', durationOf } = input
  if (row.items.length !== 2 || !clash.intervals.length) return []
  const targetItem = side === 'outgoing' ? row.items[0] : row.items[1]
  const track = targetItem.track
  const duration = durationOf(track)
  if (!(duration > 0)) return []

  const param: 'vocal' | 'mid' = mode === 'vocalStem' ? 'vocal' : 'mid'
  const targetGain = mode === 'vocalStem' ? 0.0001 : 0.25
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
  const before = cloneEnvelope(track[field] ?? [])
  let current: MixtapeGainPoint[] = normalizeMixEnvelopePoints(param, before, duration)

  for (const span of clash.intervals) {
    const windows = curveWindows(
      track,
      targetItem.startSec,
      duration,
      { start: span.startSec, end: span.endSec },
      track.studioCuts
    )
    for (const w of windows) {
      const length = w.end - w.start
      if (!(length > 0.05)) continue
      const ramp = Math.min(RAMP_SEC, length * 0.25)
      const startGain = sampleMixEnvelopeAtSec(param, current, w.start)
      const endGain = sampleMixEnvelopeAtSec(param, current, w.end)
      const inside: MixtapeGainPoint[] = [
        { sec: Number(w.start.toFixed(4)), gain: startGain },
        { sec: Number((w.start + ramp).toFixed(4)), gain: targetGain },
        { sec: Number((w.end - ramp).toFixed(4)), gain: targetGain },
        { sec: Number(w.end.toFixed(4)), gain: endGain }
      ]
      current = commitWindowPoints(param, current, w, inside, duration)
    }
  }

  if (JSON.stringify(before) === JSON.stringify(current)) return []
  return [{ id: track.id, field, before, after: current }]
}

export function buildBatchTransitionClashResolutionChanges(input: {
  rows: readonly TransitionDirectoryRow[]
  sourceDurationOf: (track: MixtapeTrack) => number
  durationOf: (track: MixtapeTrack) => number
}): AutomationChange[] {
  const { rows, sourceDurationOf, durationOf } = input
  const workingTracks = new Map<string, MixtapeTrack>()
  const merged = new Map<string, AutomationChange>()

  const resolveRowWithWorkingTracks = (row: TransitionDirectoryRow): TransitionDirectoryRow => ({
    ...row,
    items: row.items.map((item) => {
      const updated = workingTracks.get(item.track.id)
      return updated ? { ...item, track: updated } : item
    })
  })

  const recordChanges = (row: TransitionDirectoryRow, rowChanges: AutomationChange[]) => {
    for (const change of rowChanges) {
      const key = `${change.id}:${change.field}`
      const existing = merged.get(key)
      if (existing) {
        merged.set(key, { ...existing, after: change.after })
      } else {
        merged.set(key, change)
      }
      const sourceTrack =
        workingTracks.get(change.id) ?? row.items.find((item) => item.track.id === change.id)?.track
      if (sourceTrack) {
        workingTracks.set(change.id, { ...sourceTrack, [change.field]: change.after })
      }
    }
  }

  for (const rawRow of rows) {
    if (rawRow.items.length !== 2) continue
    const rowAfterVocal = resolveRowWithWorkingTracks(rawRow)
    const clash = detectTransitionClash(rowAfterVocal, sourceDurationOf, durationOf)
    if (clash && !clash.resolved) {
      const mode: ClashResolveMode = clash.hasStems ? 'vocalStem' : 'midCarve'
      const vocalChanges = buildTransitionClashResolutionChanges({
        row: rowAfterVocal,
        clash,
        mode,
        side: 'outgoing',
        durationOf
      })
      recordChanges(rowAfterVocal, vocalChanges)
    }

    const rowForBass = resolveRowWithWorkingTracks(rawRow)
    const bassClash = detectTransitionBassClash(rowForBass, durationOf)
    if (bassClash && !bassClash.resolved) {
      const bassChanges = buildTransitionBassSwapChanges({
        row: rowForBass,
        durationOf
      })
      recordChanges(rowForBass, bassChanges)
    }
  }

  return [...merged.values()].filter(
    (change) => JSON.stringify(change.before) !== JSON.stringify(change.after)
  )
}
