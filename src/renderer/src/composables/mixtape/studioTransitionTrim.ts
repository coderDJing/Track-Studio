import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'
import { normalizeVolumeMuteSegments } from './volumeMuteSegments'

const MIN_TAIL_SEC = 0.25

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
  if (tailSec < MIN_TAIL_SEC) return null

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
