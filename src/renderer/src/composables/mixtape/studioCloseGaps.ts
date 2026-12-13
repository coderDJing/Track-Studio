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

export type CloseGapsPlan = {
  entries: CloseGapEntry[]
  gapCount: number
  totalClosedSec: number
}

const MIN_GAP_SEC = 0.15

export function planCloseArrangementGaps(
  items: readonly CloseGapLayoutItem[]
): CloseGapsPlan | null {
  if (items.length < 2) return null
  const ordered = items
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)

  let runningMaxEnd = ordered[0].endSec
  let cumulativeShift = 0
  let gapCount = 0
  const entries: CloseGapEntry[] = []

  for (let i = 1; i < ordered.length; i += 1) {
    const item = ordered[i]
    const shiftedStart = item.startSec - cumulativeShift
    if (shiftedStart > runningMaxEnd + MIN_GAP_SEC) {
      const gap = shiftedStart - runningMaxEnd
      cumulativeShift += gap
      gapCount += 1
    }
    const nextStartSec = Number(Math.max(0, item.startSec - cumulativeShift).toFixed(4))
    const beforeStartSec = Number(Math.max(0, item.startSec).toFixed(4))
    if (Math.abs(nextStartSec - beforeStartSec) > 0.001) {
      entries.push({
        trackId: item.track.id,
        beforeStartSec,
        afterStartSec: nextStartSec
      })
    }
    const duration = Math.max(0, item.endSec - item.startSec)
    runningMaxEnd = Math.max(runningMaxEnd, nextStartSec + duration)
  }

  if (!entries.length || gapCount === 0) return null
  return {
    entries,
    gapCount,
    totalClosedSec: Number(cumulativeShift.toFixed(2))
  }
}
