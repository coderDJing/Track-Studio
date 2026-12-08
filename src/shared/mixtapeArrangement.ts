import type { StudioSourceWindow } from './mixtapeStudioSourceWindow'
import type { StudioInitialAutomation } from './mixtapeStudioInitialAutomation'

export type MixtapeProjectBpmPoint = { sec: number; bpm: number; source?: 'auto' | 'manual' }

export type StudioTempoPreset = { mode: 'fixed'; bpm: number } | { mode: 'glide' }

export function readStudioTempoPreset(value: unknown): StudioTempoPreset | undefined {
  if (!value || typeof value !== 'object' || !('mode' in value)) return
  if (value.mode === 'glide') return { mode: 'glide' }
  if (
    value.mode === 'fixed' &&
    'bpm' in value &&
    typeof value.bpm === 'number' &&
    Number.isFinite(value.bpm) &&
    value.bpm >= 60 &&
    value.bpm <= 200
  ) {
    return { mode: 'fixed', bpm: Number(value.bpm.toFixed(4)) }
  }
}

export type MixtapeArrangementEntry = {
  itemId: string
  startSec: number
  expectedStartSec?: number | null
  studioSourceWindow?: StudioSourceWindow | null
  initialAutomation?: StudioInitialAutomation
}

export type MixtapeArrangementSnapshot = {
  entries: MixtapeArrangementEntry[]
  bpmEnvelope: MixtapeProjectBpmPoint[]
  bpmEnvelopeDurationSec: number
  gridPhaseOffsetSec: number
  studioTempo?: StudioTempoPreset | null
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
