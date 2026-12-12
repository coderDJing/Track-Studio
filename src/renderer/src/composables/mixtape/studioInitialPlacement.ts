import { readMixSettings, mixEffects } from './studioMixPoints'
import { planMixtapeStudioPlacement } from './mixtapeStudioPlacement'
import { planStudioInitialTransitions } from './mixtapeStudioInitialTransitions'
import { buildStudioTempoPlan } from './mixtapeStudioTempo'
import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack } from './types'

export function studioInitialPlacement(
  tracks: MixtapeTrack[],
  tempo: MixtapeProjectBpmEnvelopeSnapshot,
  persistedTempo: MixtapeProjectBpmEnvelopeSnapshot | null,
  sourceDurationOf: (track: MixtapeTrack) => number,
  protectedIds: Set<string>
) {
  if (tracks.every((track) => track.startSec !== undefined)) return null
  const mix = readMixSettings()
  const placement = planMixtapeStudioPlacement({
    tracks,
    tempo,
    sourceDurationOf,
    protectedIds,
    mix
  })
  if (!placement.persistedEntries.length)
    return { tracks: placement.tracks, entries: [], snapshot: null }
  const before = { ...tempo, gridPhaseOffsetSec: placement.gridPhaseOffsetSec }
  const planned = buildStudioTempoPlan({
    before,
    tracks: placement.tracks,
    sourceDurationOf,
    preset: persistedTempo?.studioTempo ?? { mode: 'glide' },
    appendedIds: persistedTempo ? placement.appendedIds : undefined
  })
  const placed = new Map(planned?.entries.map(({ itemId, startSec }) => [itemId, startSec]))
  const snapshot = planned?.snapshot ?? before
  const initial = planStudioInitialTransitions({
    style: mix?.style,
    personal: mix?.personal,
    fx: mix && mixEffects(mix),
    tracks: placement.tracks.map((track) =>
      placed.has(track.id) ? { ...track, startSec: placed.get(track.id)! } : track
    ),
    entries: placement.persistedEntries.map((entry) => ({
      ...entry,
      startSec: placed.get(entry.itemId) ?? entry.startSec
    })),
    tempo: snapshot,
    appendedIds: placement.appendedIds,
    protectedIds,
    sourceDurationOf
  })
  return { ...initial, snapshot }
}
