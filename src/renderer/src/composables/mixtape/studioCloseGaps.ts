import {
  roundSampleSec,
  type ArrangementChanges,
  type ArrangementSampleChange,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { findUncoveredSilenceGaps } from './mixtapeExportFlightCheck'
import { sampleAnchorId } from './mixtapeSampleLinks'
import type { MixtapeTrack } from './types'

export type CloseGapLayoutItem = {
  track: MixtapeTrack
  startSec: number
  endSec: number
}

export type CloseGapEntry = {
  trackId: string
  beforeStartSec: number
  afterStartSec: number
}

export type CloseGapsOptions = {
  sampleSpans?: readonly { startSec: number; endSec: number }[]
  rawClips?: readonly MixtapeSampleClip[]
}

export type CloseGapsPlan = {
  entries: CloseGapEntry[]
  sampleChanges: ArrangementSampleChange[]
  arrangementChange: ArrangementChanges
  gapCount: number
  totalClosedSec: number
}

const MIN_GAP_SEC = 0.15

export function planCloseArrangementGaps(
  items: readonly CloseGapLayoutItem[],
  options?: CloseGapsOptions
): CloseGapsPlan | null {
  if (items.length < 2) return null
  const ordered = items
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)

  let runningOrigMaxEnd = ordered[0].endSec
  let cumulativeShift = 0
  let gapCount = 0
  const closedIntervals: Array<{ start: number; end: number }> = []
  const entries: CloseGapEntry[] = []
  const trackStartAfterById = new Map<string, number>()
  trackStartAfterById.set(ordered[0].track.id, Number(Math.max(0, ordered[0].startSec).toFixed(4)))

  for (let i = 1; i < ordered.length; i += 1) {
    const item = ordered[i]
    if (item.startSec > runningOrigMaxEnd + MIN_GAP_SEC) {
      const uncovered = findUncoveredSilenceGaps(
        runningOrigMaxEnd,
        item.startSec,
        options?.sampleSpans,
        MIN_GAP_SEC
      )
      if (uncovered.length > 0) {
        gapCount += 1
        for (const sub of uncovered) {
          cumulativeShift += sub.end - sub.start
          closedIntervals.push(sub)
        }
      }
    }
    const nextStartSec = Number(Math.max(0, item.startSec - cumulativeShift).toFixed(4))
    const beforeStartSec = Number(Math.max(0, item.startSec).toFixed(4))
    trackStartAfterById.set(item.track.id, nextStartSec)
    if (Math.abs(nextStartSec - beforeStartSec) > 0.001) {
      entries.push({
        trackId: item.track.id,
        beforeStartSec,
        afterStartSec: nextStartSec
      })
    }
    runningOrigMaxEnd = Math.max(runningOrigMaxEnd, item.endSec)
  }

  if (!entries.length || gapCount === 0) return null

  const shiftAt = (sec: number): number => {
    let shift = 0
    for (const iv of closedIntervals) {
      if (sec <= iv.start) break
      shift += Math.max(0, Math.min(sec, iv.end) - iv.start)
    }
    return shift
  }

  const sampleChanges: ArrangementSampleChange[] = []
  for (const raw of options?.rawClips ?? []) {
    let nextStart: number
    if (raw.followOffsetSec !== undefined) {
      const anchorAfter = trackStartAfterById.get(sampleAnchorId(raw))
      if (anchorAfter === undefined) continue
      nextStart = roundSampleSec(Math.max(0, anchorAfter + raw.followOffsetSec))
    } else {
      const delta = shiftAt(raw.startSec)
      if (delta <= 0.0005) continue
      nextStart = roundSampleSec(Math.max(0, raw.startSec - delta))
    }
    if (Math.abs(nextStart - raw.startSec) > 0.0005) {
      sampleChanges.push({
        id: raw.id,
        before: raw,
        after: { ...raw, startSec: nextStart }
      })
    }
  }

  return {
    entries,
    sampleChanges,
    arrangementChange: {
      positions: entries.map((entry) => ({
        id: entry.trackId,
        before: entry.beforeStartSec,
        after: entry.afterStartSec
      })),
      samples: sampleChanges
    },
    gapCount,
    totalClosedSec: Number(cumulativeShift.toFixed(2))
  }
}
