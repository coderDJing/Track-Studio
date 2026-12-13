import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'
import { normalizeVolumeMuteSegments } from './volumeMuteSegments'

const MIN_TRIM_SEC = 0.25

export type TransitionTailState = {
  trackId: string
  startSec: number
  endSec: number
  tailSec: number
  muted: boolean
}

export function inspectTransitionOutgoingTail(
  row: TransitionDirectoryRow,
  durationOf: (track: MixtapeTrack) => number
): TransitionTailState | null {
  if (row.items.length !== 2 || !(row.end > row.start)) return null
  const outgoing = row.items[0]
  const duration = durationOf(outgoing.track)
  if (!(duration > 0)) return null
  const startSec = Number(Math.max(0, row.end - outgoing.startSec).toFixed(4))
  const endSec = Number(duration.toFixed(4))
  const tailSec = endSec - startSec
  if (tailSec < MIN_TRIM_SEC) return null

  const segments = normalizeVolumeMuteSegments(outgoing.track.volumeMuteSegments, duration)
  const muted = segments.some((s) => s.startSec <= startSec + 0.02 && s.endSec >= endSec - 0.02)
  return {
    trackId: outgoing.track.id,
    startSec,
    endSec,
    tailSec: Number(tailSec.toFixed(2)),
    muted
  }
}

export function inspectTransitionIncomingIntro(
  row: TransitionDirectoryRow,
  durationOf: (track: MixtapeTrack) => number
): TransitionTailState | null {
  if (row.items.length !== 2 || !(row.end > row.start)) return null
  const incoming = row.items[1]
  const duration = durationOf(incoming.track)
  if (!(duration > 0)) return null
  const startSec = 0
  const endSec = Number(Math.min(duration, Math.max(0, row.start - incoming.startSec)).toFixed(4))
  const introSec = endSec - startSec
  if (introSec < MIN_TRIM_SEC) return null

  const segments = normalizeVolumeMuteSegments(incoming.track.volumeMuteSegments, duration)
  const muted = segments.some((s) => s.startSec <= startSec + 0.02 && s.endSec >= endSec - 0.02)
  return {
    trackId: incoming.track.id,
    startSec,
    endSec,
    tailSec: Number(introSec.toFixed(2)),
    muted
  }
}

export function collectUnmutedTransitionTrimTargets(
  rows: readonly TransitionDirectoryRow[],
  durationOf: (track: MixtapeTrack) => number
): TransitionTailState[] {
  const targets: TransitionTailState[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const tail = inspectTransitionOutgoingTail(row, durationOf)
    if (tail && !tail.muted) {
      const key = `${tail.trackId}:${tail.startSec}:${tail.endSec}`
      if (!seen.has(key)) {
        seen.add(key)
        targets.push(tail)
      }
    }
    const intro = inspectTransitionIncomingIntro(row, durationOf)
    if (intro && !intro.muted) {
      const key = `${intro.trackId}:${intro.startSec}:${intro.endSec}`
      if (!seen.has(key)) {
        seen.add(key)
        targets.push(intro)
      }
    }
  }
  return targets
}
