import type { MixtapeArrangementEntry } from '@shared/mixtapeArrangement'
import { hasStudioSourceTailEdits } from '@shared/mixtapeStudioSourceWindow'
import {
  isStudioInitialEnvelopeField,
  studioInitialEnvelopeKey
} from '@shared/mixtapeStudioInitialAutomation'
import { buildClubCraftPresetEnvelope } from './clubCraftPresetEnvelope'
import { clubCraftMixPresetLanes } from './clubCraftTransitionPresets'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { TransitionPair } from './transitionPresets'
import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack } from './types'

const MIN_TRANSITION_SECONDS = 0.01

export function planStudioInitialTransitions(input: {
  tracks: MixtapeTrack[]
  entries: MixtapeArrangementEntry[]
  tempo: MixtapeProjectBpmEnvelopeSnapshot
  appendedIds: ReadonlySet<string>
  protectedIds: ReadonlySet<string>
  sourceDurationOf: (track: MixtapeTrack) => number
}) {
  const { tracks, entries, tempo, appendedIds, protectedIds, sourceDurationOf } = input
  const grid = createMixtapeMasterGrid({
    points: tempo.bpmEnvelope,
    phaseOffsetSec: tempo.gridPhaseOffsetSec,
    fallbackBpm: tempo.bpmEnvelope[0]?.bpm ?? 120
  })
  const beatClock = { beatAt: grid.mapSecToBeats, timeAt: grid.mapBeatsToSec }
  const placements = new Map(entries.map((entry) => [entry.itemId, entry]))
  const clips = tracks.map((track) => {
    const runtime = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: sourceDurationOf(track),
      previewClock: tempo
    })
    return {
      track: { ...track },
      startSec: track.startSec ?? 0,
      duration: Math.min(runtime.durationSec, track.mixOutSec ?? Infinity),
      canInitialize:
        !track.fileMissing && !protectedIds.has(track.id) && !hasStudioSourceTailEdits(track)
    }
  })
  const preset = 'bassSwap'
  for (let index = 1; index < clips.length; index++) {
    const outgoing = clips[index - 1]
    const incoming = clips[index]
    if (
      !appendedIds.has(incoming.track.id) ||
      outgoing.track.fileMissing ||
      incoming.track.fileMissing
    )
      continue
    const start = Math.max(outgoing.startSec, incoming.startSec)
    const end = Math.min(
      outgoing.startSec + outgoing.duration,
      incoming.startSec + incoming.duration
    )
    if (end - start < MIN_TRANSITION_SECONDS) continue
    const pivot = beatClock.timeAt((beatClock.beatAt(start) + beatClock.beatAt(end)) / 2)
    const target: TransitionPair = {
      start,
      end,
      overlap: { start, end },
      outgoing: outgoing.track.id,
      incoming: incoming.track.id,
      pivot,
      fadeStart: start,
      fadeEnd: end,
      beatClock
    }
    for (const lane of clubCraftMixPresetLanes(preset)) {
      const { track, startSec, duration, canInitialize } =
        lane.side === 'outgoing' ? outgoing : incoming
      if (!canInitialize) continue
      const { field, base, after } = buildClubCraftPresetEnvelope({
        preset,
        lane,
        track,
        startSec,
        duration,
        target
      })
      if (
        !isStudioInitialEnvelopeField(field) ||
        studioInitialEnvelopeKey(base) === studioInitialEnvelopeKey(after)
      )
        continue
      const entry = placements.get(track.id) ?? {
        itemId: track.id,
        startSec,
        expectedStartSec: startSec
      }
      const changes = entry.initialAutomation ?? {}
      changes[field] = { before: changes[field]?.before ?? track[field] ?? [], after }
      placements.set(track.id, { ...entry, initialAutomation: changes })
      track[field] = after
      track.studioInitialEnvelopeKeys = {
        ...track.studioInitialEnvelopeKeys,
        [field]: studioInitialEnvelopeKey(after)
      }
    }
  }
  return { tracks: clips.map(({ track }) => track), entries: [...placements.values()] }
}
