import { harmonicTimelinePlan } from './harmonicTimelinePlan'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { resolveDefaultGlobalBpmFromTracks } from './mixtapeGlobalTempoModel'
import type { MixtapeOrderOptions } from '@shared/mixtapeHarmonicOrder'
import type { SetAutoOrderMode } from '@shared/setAutoOrder'
import type { MixtapeProjectBpmEnvelopeSnapshot, TimelineTrackLayout } from './types'

export type StudioOrderRequest = {
  layout: TimelineTrackLayout[]
  duration: Record<string, number>
  lanes: number
  tempo: MixtapeProjectBpmEnvelopeSnapshot
  manualIds?: string[]
  offerVariations?: boolean
  mode: SetAutoOrderMode | 'manual'
  options: MixtapeOrderOptions
}
export type StudioOrderPlan = ReturnType<typeof harmonicTimelinePlan>
export function planStudioOrder(data: StudioOrderRequest) {
  const { layout, duration, lanes, tempo, mode, options } = data
  const grid = createMixtapeMasterGrid({
    points: tempo.bpmEnvelope,
    phaseOffsetSec: tempo.gridPhaseOffsetSec,
    fallbackBpm: resolveDefaultGlobalBpmFromTracks(layout.map((i) => i.track))
  })
  const lengths = new Map<string, Map<number, number>>()
  const plan = harmonicTimelinePlan(
    layout,
    lanes,
    mode,
    grid,
    (track, startSec) => {
      const starts = lengths.get(track.id) ?? new Map<number, number>()
      const cached = starts.get(startSec)
      if (cached !== undefined) return cached
      const snapshot = buildTrackRuntimeTempoSnapshot({
        track: { ...track, startSec },
        sourceDurationSec: duration[track.id],
        previewClock: tempo
      })
      const length = Math.min(snapshot.durationSec, track.mixOutSec ?? Infinity)
      starts.set(startSec, length)
      lengths.set(track.id, starts)
      return length
    },
    data.manualIds ?? null,
    options,
    data.offerVariations
  )
  return plan
}
