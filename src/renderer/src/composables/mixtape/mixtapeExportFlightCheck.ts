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

export function resolveTrackMaxTempoStretch(
  track: MixtapeTrack
): { signedRatio: number; origBpm: number; targetBpm: number } | null {
  const origBpm = Number(track.originalBpm)
  const targetBpm = Number(track.bpm)
  if (
    !Number.isFinite(origBpm) ||
    !(origBpm > 0) ||
    !Number.isFinite(targetBpm) ||
    !(targetBpm > 0)
  ) {
    return null
  }
  const maxAbs = Math.abs(targetBpm - origBpm) / origBpm
  if (maxAbs <= MAX_RECOMMENDED_TEMPO_STRETCH_RATIO) return null
  return {
    signedRatio: (targetBpm - origBpm) / origBpm,
    origBpm,
    targetBpm
  }
}

export function buildMixtapeExportFlightCheck(
  input: BuildMixtapeExportFlightCheckInput
): MixtapeExportPreflight {
  const {
    tracks,
    layoutItems,
    studioRows,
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

    const stretch = resolveTrackMaxTempoStretch(track)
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
      const gapSec = cur.start - covered.end
      if (gapSec >= 0.2) {
        gapCount++
        issues.push({
          id: `gap:${covered.track.id}:${cur.track.id}:${covered.end.toFixed(2)}`,
          kind: 'gap',
          severity: 'warn',
          startSec: covered.end,
          endSec: cur.start,
          trackId: cur.track.id,
          trackTitle: resolveTrackTitle(covered.track),
          nextTrackTitle: resolveTrackTitle(cur.track),
          detailValue: `${gapSec.toFixed(1)}s`
        })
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
