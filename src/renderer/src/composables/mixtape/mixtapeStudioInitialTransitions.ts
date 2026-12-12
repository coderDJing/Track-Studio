import type { MixtapeArrangementEntry } from '@shared/mixtapeArrangement'
import { hasStudioSourceTailEdits } from '@shared/mixtapeStudioSourceWindow'
import {
  isStudioInitialEnvelopeField,
  studioInitialEnvelopeKey
} from '@shared/mixtapeStudioInitialAutomation'
import { planInitialFx, applyInitialFx } from '@shared/mixtapeStudioInitialFx'
import { hasStudioStemAssets } from './mixtapeStudioStem'
import type { StudioMixSettings } from './studioMixPoints'
import { mixLanes, buildMixEnvelope, type StudioMixStyle } from './studioMixStyle'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { TransitionPair } from './transitionPresets'
import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack } from './types'

const MIN_TRANSITION_SECONDS = 0.01

export function planStudioInitialTransitions(input: {
  tracks: MixtapeTrack[]
  entries: MixtapeArrangementEntry[]
  tempo: MixtapeProjectBpmEnvelopeSnapshot
  style?: StudioMixStyle
  personal?: StudioMixSettings['personal']
  fx?: StudioMixSettings['fx'] | import('@shared/mixtapeStudioFxSet').StudioFxSet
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
  const clips = tracks.map((track, i) => {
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
        !track.fileMissing &&
        !protectedIds.has(track.id) &&
        !hasStudioSourceTailEdits(track, tracks[i + 1]?.id)
    }
  })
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
    if (input.fx && outgoing.canInitialize && incoming.canInitialize) {
      const { track, startSec } = outgoing
      const initialFx = planInitialFx(track, incoming.track.id, input.fx)
      if (initialFx && !initialFx.before) {
        const entry = placements.get(track.id) ?? {
          itemId: track.id,
          startSec,
          expectedStartSec: startSec
        }
        placements.set(track.id, { ...entry, initialFx })
        applyInitialFx(track, initialFx)
      }
    }
    const personal = input.personal
    const missingStems =
      personal?.stems &&
      (!hasStudioStemAssets(outgoing.track) || !hasStudioStemAssets(incoming.track))
    for (const lane of mixLanes(
      input.style,
      missingStems ? { ...personal, stems: undefined } : personal
    )) {
      const { track, startSec, duration, canInitialize } =
        lane.side === 'outgoing' ? outgoing : incoming
      if (!canInitialize) continue
      const { field, base, after } = buildMixEnvelope({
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
