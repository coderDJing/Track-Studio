import { readFreeTempoPairs, type FreeTempoPair } from '@shared/mixtapeArrangement'
import { appendFreeTempo, buildFreeTempoProfiles, type Profile } from './studioFreeTempo'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { roundTrackTempoSec as round } from './trackTempoModel'
import type { MixtapeCueOverlapRow } from './mixtapeCueOverlap'
import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack, MixtapeBpmPoint } from './types'
import type { StudioSourceWindow } from '@shared/mixtapeStudioSourceWindow'

export const harmonizeSyncKey = 'frkb_mixtape_harmonize_sync_v1'
export function readHarmonizeSync() {
  try {
    return localStorage.getItem(harmonizeSyncKey) !== 'off'
  } catch {
    return true
  }
}

export function harmonizeTempo(input: {
  sync: boolean
  tracks: MixtapeTrack[]
  rows: MixtapeCueOverlapRow[]
  windows: Map<string, StudioSourceWindow | undefined>
  tempo: MixtapeProjectBpmEnvelopeSnapshot
  duration: (track: MixtapeTrack) => number
}) {
  const { sync, tracks, rows, windows, tempo } = input
  const { bpmEnvelope, gridPhaseOffsetSec } = tempo
  const assigned: FreeTempoPair[] = []
  const incoming = new Set<string>(),
    outgoing = new Set<string>()
  for (const [index, row] of rows.entries()) {
    if (!row.join || row.error) continue
    outgoing.add(rows[index - 1].id)
    incoming.add(row.id)
    if (!sync) assigned.push({ outgoing: rows[index - 1].id, incoming: row.id })
  }
  const before = readFreeTempoPairs(tempo.freeTempoPairs)
  const locked = new Set(tracks.filter((t) => t.positionLockIds?.length).map((t) => t.id))
  const kept = before.filter(
    (pair) =>
      locked.has(pair.outgoing) ||
      locked.has(pair.incoming) ||
      (!outgoing.has(pair.outgoing) && !incoming.has(pair.incoming))
  )
  const after = [...kept, ...assigned]
  const planned = tracks.map((t, i) => ({
    ...t,
    startSec: rows[i].startSec,
    studioSourceWindow: windows.get(t.id)
  }))
  const duration = (track: MixtapeTrack, points: MixtapeBpmPoint[]) =>
    buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: input.duration(track),
      previewClock: { bpmEnvelope: points, freeTempoPairs: [], gridPhaseOffsetSec }
    }).durationSec
  const grid = (points: MixtapeBpmPoint[]) =>
    createMixtapeMasterGrid({
      points,
      phaseOffsetSec: gridPhaseOffsetSec,
      fallbackBpm: points[0]?.bpm ?? 120
    })
  const master = grid(bpmEnvelope)
  // Lay out left-to-right. Playing an intro at its own BPM consumes a different
  // number of source beats before the track returns to the master clock.
  if (assigned.length) {
    const work: Profile = buildFreeTempoProfiles(planned, bpmEnvelope, kept, duration)
    const old = rows.map((row) => row.startSec)
    for (let i = 1; i < rows.length; i++) {
      const a = planned[i - 1],
        b = planned[i],
        row = rows[i]
      const prior = work.get(a.id)
      if (row.join && !row.error) {
        const local = prior ? grid(prior.points) : master
        const beatDelta = master.mapSecToBeats(old[i]) - master.mapSecToBeats(old[i - 1])
        b.startSec = row.startSec = round(
          local.mapBeatsToSec(local.mapSecToBeats(a.startSec) + beatDelta)
        )
        appendFreeTempo(work, a, b, bpmEnvelope, duration)
        if (!work.has(b.id)) row.error = 'cueOrder'
      } else if (a.startSec !== old[i - 1]) {
        b.startSec = row.startSec = round(a.startSec + old[i] - old[i - 1])
      }
    }
  }
  const profiles = buildFreeTempoProfiles(planned, bpmEnvelope, after, duration)
  return { before, after, profiles, grid }
}
