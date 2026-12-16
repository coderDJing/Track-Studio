import { hasStudioStemAssets, hasStudioStemAutomation } from './mixtapeStudioStem'
import { detectTransitionBassClash, detectTransitionClash } from './studioTransitionClash'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack, TimelineTrackLayout } from './types'

export type MixtapeFlightCheckIssueKind =
  'missing' | 'clash' | 'gap' | 'bpmStretch' | 'unreadyStem' | 'reviewFlag'

export type MixtapeFlightCheckIssue = {
  id: string
  kind: MixtapeFlightCheckIssueKind
  severity: 'error' | 'warn'
  startSec: number
  endSec: number
  trackId?: string
  trackTitle: string
  nextTrackTitle?: string
  detailValue?: string
}

export type MixtapeExportPreflight = {
  clashCount: number
  gapCount: number
  missingCount: number
  stretchCount: number
  unreadyStemCount: number
  reviewFlagCount: number
  unreadyStemFilePaths: string[]
  issues: MixtapeFlightCheckIssue[]
}

export type BuildMixtapeExportFlightCheckInput = {
  tracks: readonly MixtapeTrack[]
  layoutItems: readonly Pick<TimelineTrackLayout, 'track' | 'startSec'>[]
  studioRows: readonly TransitionDirectoryRow[]
  sampleSpans?: readonly { startSec: number; endSec: number }[]
  globalBpmEnvelope?: readonly { sec: number; bpm: number }[]
  isStemMixMode?: boolean
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackTitle?: (track: MixtapeTrack) => string
  hasReviewFlag?: (trackIds: string[]) => boolean
}

export const MAX_RECOMMENDED_TEMPO_STRETCH_RATIO = 0.08

function defaultTrackTitle(track: MixtapeTrack): string {
  return String(track.title || track.filePath || track.id).trim() || track.id
}

export function sampleEnvelopeBpmsInWindow(
  envelope: readonly { sec: number; bpm: number }[] | undefined,
  startSec: number,
  endSec: number
): number[] {
  if (!envelope?.length || !(endSec >= startSec)) return []
  const pts = envelope
    .filter((p) => Number.isFinite(p.sec) && Number.isFinite(p.bpm) && p.bpm > 0)
    .slice()
    .sort((a, b) => a.sec - b.sec)
  if (!pts.length) return []

  const evalAt = (sec: number): number => {
    if (sec <= pts[0].sec) return pts[0].bpm
    const last = pts[pts.length - 1]
    if (sec >= last.sec) return last.bpm
    for (let i = 1; i < pts.length; i++) {
      const right = pts[i]
      if (sec <= right.sec) {
        const left = pts[i - 1]
        const span = right.sec - left.sec
        if (span <= 0.0001) return right.bpm
        return left.bpm + ((sec - left.sec) / span) * (right.bpm - left.bpm)
      }
    }
    return last.bpm
  }

  const values = [evalAt(startSec), evalAt(endSec)]
  for (const pt of pts) {
    if (pt.sec > startSec && pt.sec < endSec) values.push(pt.bpm)
  }
  return values
}

export function resolveTrackMaxTempoStretch(
  track: MixtapeTrack,
  extraCandidateBpms?: readonly number[]
): { signedRatio: number; origBpm: number; targetBpm: number } | null {
  const origBpm = Number(track.originalBpm)
  if (!Number.isFinite(origBpm) || !(origBpm > 0)) return null

  const candidates: number[] = []
  if (extraCandidateBpms && extraCandidateBpms.length > 0) {
    for (const bpm of extraCandidateBpms) {
      if (Number.isFinite(bpm) && bpm > 0) candidates.push(bpm)
    }
  }
  if (!candidates.length) {
    const targetBpm = Number(track.bpm)
    if (Number.isFinite(targetBpm) && targetBpm > 0) candidates.push(targetBpm)
  }
  if (!candidates.length) return null

  let extremeBpm = candidates[0]
  let maxAbs = Math.abs(extremeBpm - origBpm) / origBpm
  for (const bpm of candidates.slice(1)) {
    const abs = Math.abs(bpm - origBpm) / origBpm
    if (abs > maxAbs) {
      maxAbs = abs
      extremeBpm = bpm
    }
  }
  if (maxAbs <= MAX_RECOMMENDED_TEMPO_STRETCH_RATIO) return null
  return {
    signedRatio: (extremeBpm - origBpm) / origBpm,
    origBpm,
    targetBpm: extremeBpm
  }
}

export function findUncoveredSilenceGaps(
  gapStart: number,
  gapEnd: number,
  sampleSpans: readonly { startSec: number; endSec: number }[] | undefined,
  minGapSec = 0.2
): { start: number; end: number }[] {
  if (gapEnd - gapStart < minGapSec) return []
  if (!sampleSpans?.length) return [{ start: gapStart, end: gapEnd }]

  const clipped = sampleSpans
    .map((s) => ({
      start: Math.max(gapStart, s.startSec),
      end: Math.min(gapEnd, s.endSec)
    }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)

  if (!clipped.length) return [{ start: gapStart, end: gapEnd }]

  const gaps: { start: number; end: number }[] = []
  let cursor = gapStart
  for (const span of clipped) {
    if (span.start - cursor >= minGapSec) {
      gaps.push({ start: cursor, end: span.start })
    }
    if (span.end > cursor) cursor = span.end
  }
  if (gapEnd - cursor >= minGapSec) {
    gaps.push({ start: cursor, end: gapEnd })
  }
  return gaps
}

export function buildMixtapeExportFlightCheck(
  input: BuildMixtapeExportFlightCheckInput
): MixtapeExportPreflight {
  const {
    tracks,
    layoutItems,
    studioRows,
    sampleSpans,
    globalBpmEnvelope,
    isStemMixMode = false,
    resolveTrackDurationSeconds,
    resolveTrackSourceDurationSeconds,
    resolveTrackTitle = defaultTrackTitle,
    hasReviewFlag
  } = input

  const issues: MixtapeFlightCheckIssue[] = []
  const placementByTrackId = new Map<string, { startSec: number; endSec: number }>()
  for (const item of layoutItems) {
    const dur = Math.max(0, resolveTrackDurationSeconds(item.track))
    const prev = placementByTrackId.get(item.track.id)
    if (!prev || item.startSec < prev.startSec) {
      placementByTrackId.set(item.track.id, {
        startSec: item.startSec,
        endSec: item.startSec + dur
      })
    }
  }

  let missingCount = 0
  let stretchCount = 0
  let unreadyStemCount = 0
  const unreadyStemPathSet = new Set<string>()

  for (const track of tracks) {
    const span = placementByTrackId.get(track.id) ?? {
      startSec: Number(track.startSec) || 0,
      endSec: (Number(track.startSec) || 0) + Math.max(0, resolveTrackDurationSeconds(track))
    }
    const trackTitle = resolveTrackTitle(track)

    if (track.fileMissing) {
      missingCount++
      issues.push({
        id: 'missing:' + track.id,
        kind: 'missing',
        severity: 'error',
        startSec: span.startSec,
        endSec: span.endSec,
        trackId: track.id,
        trackTitle
      })
      continue
    }

    const envelopeBpms = sampleEnvelopeBpmsInWindow(globalBpmEnvelope, span.startSec, span.endSec)
    const stretch = resolveTrackMaxTempoStretch(track, envelopeBpms)
    if (stretch) {
      stretchCount++
      const pct = stretch.signedRatio * 100
      issues.push({
        id: 'stretch:' + track.id,
        kind: 'bpmStretch',
        severity: 'warn',
        startSec: span.startSec,
        endSec: span.endSec,
        trackId: track.id,
        trackTitle,
        detailValue: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}% (${stretch.origBpm.toFixed(1)} → ${stretch.targetBpm.toFixed(1)} BPM)`
      })
    }

    if ((isStemMixMode || hasStudioStemAutomation(track)) && !hasStudioStemAssets(track)) {
      unreadyStemCount++
      if (track.filePath?.trim()) unreadyStemPathSet.add(track.filePath)
      issues.push({
        id: 'stem:' + track.id,
        kind: 'unreadyStem',
        severity: 'warn',
        startSec: span.startSec,
        endSec: span.endSec,
        trackId: track.id,
        trackTitle
      })
    }
  }

  let clashCount = 0
  let reviewFlagCount = 0
  for (const row of studioRows) {
    const firstTrack = row.items[0]?.track
    const secondTrack = row.items[1]?.track
    if (row.items.length === 2 && firstTrack && secondTrack) {
      const vocal = detectTransitionClash(
        row,
        resolveTrackSourceDurationSeconds,
        resolveTrackDurationSeconds
      )
      const bass = detectTransitionBassClash(row, resolveTrackDurationSeconds)
      const hasVocal = Boolean(vocal && !vocal.resolved)
      const hasBass = Boolean(bass && !bass.resolved)
      if (hasVocal || hasBass) {
        clashCount++
        issues.push({
          id: `clash:${firstTrack.id}:${secondTrack.id}:${row.start.toFixed(2)}`,
          kind: 'clash',
          severity: 'warn',
          startSec: row.start,
          endSec: row.end,
          trackId: firstTrack.id,
          trackTitle: resolveTrackTitle(firstTrack),
          nextTrackTitle: resolveTrackTitle(secondTrack),
          detailValue: hasVocal && hasBass ? 'Vocal + Bass' : hasVocal ? 'Vocal' : 'Bass'
        })
      }
    }

    if (firstTrack && hasReviewFlag?.(row.items.map(({ track }) => track.id))) {
      reviewFlagCount++
      issues.push({
        id: `review:${row.items.map(({ track }) => track.id).join(':')}:${row.start.toFixed(2)}`,
        kind: 'reviewFlag',
        severity: 'warn',
        startSec: row.start,
        endSec: row.end,
        trackId: firstTrack.id,
        trackTitle: resolveTrackTitle(firstTrack),
        nextTrackTitle: secondTrack ? resolveTrackTitle(secondTrack) : undefined
      })
    }
  }

  const orderedSpans = layoutItems
    .filter((item) => !item.track.fileMissing)
    .map((item) => ({
      track: item.track,
      start: item.startSec,
      end: item.startSec + Math.max(0, resolveTrackDurationSeconds(item.track))
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end)

  let gapCount = 0
  if (orderedSpans.length >= 2) {
    let covered = orderedSpans[0]
    for (let i = 1; i < orderedSpans.length; i++) {
      const cur = orderedSpans[i]
      if (cur.start - covered.end >= 0.2) {
        const uncovered = findUncoveredSilenceGaps(covered.end, cur.start, sampleSpans, 0.2)
        for (const sub of uncovered) {
          gapCount++
          issues.push({
            id: `gap:${covered.track.id}:${cur.track.id}:${sub.start.toFixed(2)}`,
            kind: 'gap',
            severity: 'warn',
            startSec: sub.start,
            endSec: sub.end,
            trackId: cur.track.id,
            trackTitle: resolveTrackTitle(covered.track),
            nextTrackTitle: resolveTrackTitle(cur.track),
            detailValue: `${(sub.end - sub.start).toFixed(1)}s`
          })
        }
      }
      if (cur.end > covered.end) covered = cur
    }
  }

  issues.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
    return a.startSec - b.startSec
  })

  return {
    clashCount,
    gapCount,
    missingCount,
    stretchCount,
    unreadyStemCount,
    reviewFlagCount,
    unreadyStemFilePaths: [...unreadyStemPathSet],
    issues
  }
}
