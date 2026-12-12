import type { StudioSourceWindow } from './mixtapeStudioSourceWindow'
import type { StudioInitialAutomation } from './mixtapeStudioInitialAutomation'

export type MixtapeProjectBpmPoint = { sec: number; bpm: number; source?: 'auto' | 'manual' }

export type FreeTempoPair = { outgoing: string; incoming: string }
export function isFreeTempoPair(value: unknown): value is FreeTempoPair {
  return (
    !!value &&
    typeof value === 'object' &&
    'outgoing' in value &&
    typeof value.outgoing === 'string' &&
    !!value.outgoing.trim() &&
    'incoming' in value &&
    typeof value.incoming === 'string' &&
    !!value.incoming.trim() &&
    value.outgoing !== value.incoming
  )
}
export function readFreeTempoPairs(raw: unknown): FreeTempoPair[] {
  return Array.isArray(raw)
    ? raw.filter(isFreeTempoPair).map(({ outgoing, incoming }) => ({ outgoing, incoming }))
    : []
}
export function hasFreeTempo(pairs: FreeTempoPair[], pair: FreeTempoPair) {
  return pairs.some((p) => p.incoming === pair.incoming && p.outgoing === pair.outgoing)
}
export function toggleFreeTempo(pairs: FreeTempoPair[], pair: FreeTempoPair) {
  return hasFreeTempo(pairs, pair)
    ? pairs.filter((p) => p.incoming !== pair.incoming || p.outgoing !== pair.outgoing)
    : [...pairs, { outgoing: pair.outgoing, incoming: pair.incoming }]
}

export type StudioTempoPreset =
  { mode: 'fixed'; bpm: number; endBpm?: number } | { mode: 'glide' } | { mode: 'manual' }

export function readStudioTempoPreset(value: unknown): StudioTempoPreset | undefined {
  if (!value || typeof value !== 'object' || !('mode' in value)) return
  if (value.mode === 'glide' || value.mode === 'manual') return { mode: value.mode }
  if (
    value.mode === 'fixed' &&
    'bpm' in value &&
    typeof value.bpm === 'number' &&
    Number.isFinite(value.bpm) &&
    value.bpm >= 60 &&
    value.bpm <= 200
  ) {
    const bpm = Number(value.bpm.toFixed(4))
    if ('endBpm' in value && value.endBpm !== undefined) {
      const end = value.endBpm
      if (typeof end !== 'number' || !Number.isFinite(end) || end < 60 || end > 200) return
      const endBpm = Number(end.toFixed(4))
      if (endBpm !== bpm) return { mode: 'fixed', bpm, endBpm }
    }
    return { mode: 'fixed', bpm }
  }
}

export type MixtapeArrangementEntry = {
  itemId: string
  startSec: number
  expectedStartSec?: number | null
  studioSourceWindow?: StudioSourceWindow | null
  initialFx?: import('./mixtapeStudioInitialFx').InitialFxPatch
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
