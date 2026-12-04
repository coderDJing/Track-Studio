export type MixtapeProjectBpmPoint = { sec: number; bpm: number; source?: 'auto' | 'manual' }

export type MixtapeArrangementSnapshot = {
  entries: Array<{ itemId: string; startSec: number }>
  bpmEnvelope: MixtapeProjectBpmPoint[]
  bpmEnvelopeDurationSec: number
  gridPhaseOffsetSec: number
}

export type MixtapeArrangementRequest = MixtapeArrangementSnapshot & {
  playlistId: string
  expectedLayout?: string
  expectedTempo?: string
  restoreGeneratedTempo?: boolean
}

export type MixtapeArrangementResult = {
  updated: number
  snapshot: MixtapeArrangementSnapshot
}

type Clock = Omit<MixtapeArrangementSnapshot, 'entries' | 'gridPhaseOffsetSec'> & {
  gridPhaseOffsetSec?: number
}
export function arrangementTempoKey(clock: Clock) {
  const round = (n: number) => Number(n.toFixed(4))
  return JSON.stringify([
    clock.bpmEnvelope.map((p) => [round(p.sec), round(p.bpm), p.source]),
    round(clock.bpmEnvelopeDurationSec),
    round(clock.gridPhaseOffsetSec || 0)
  ])
}
export function arrangementLayoutKey(
  items: readonly { id: string; mixOrder: number; startSec?: number; positionLockIds?: string[] }[]
) {
  return JSON.stringify(
    [...items]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((t) => [
        t.id,
        t.mixOrder,
        Number((t.startSec || 0).toFixed(4)),
        [...(t.positionLockIds || [])].sort()
      ])
  )
}
