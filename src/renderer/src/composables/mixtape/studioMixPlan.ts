import {
  hasStudioSourceTailEdits,
  readStudioSourceWindow,
  type StudioSourceWindow
} from '@shared/mixtapeStudioSourceWindow'
import { harmonizeTempo } from './studioHarmonizeTempo'
import { hasStudioStemAssets } from './mixtapeStudioStem'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import {
  buildStudioArrangementEntries,
  type MixtapeCueOverlapRow,
  type MixtapeCueOverlapPlan
} from './mixtapeCueOverlap'
import {
  chooseStudioJoin,
  mixSource,
  validMixSettings,
  type StudioMixSettings
} from './studioMixPoints'
import type { MixtapeTrack, MixtapeProjectBpmEnvelopeSnapshot } from './types'
import { roundTrackTempoSec as round } from './trackTempoModel'

export function buildStudioMixPlan(input: {
  tracks: MixtapeTrack[]
  settings: StudioMixSettings
  tempo: MixtapeProjectBpmEnvelopeSnapshot
  resolveSourceDuration: (track: MixtapeTrack) => number
  protectedIds?: ReadonlySet<string>
  sync?: boolean
}): MixtapeCueOverlapPlan & { tempoPlan?: ReturnType<typeof harmonizeTempo> } {
  const { settings, tempo, protectedIds = new Set<string>() } = input
  const tracks = [...input.tracks].sort(
    (a, b) => (a.startSec ?? 0) - (b.startSec ?? 0) || a.mixOrder - b.mixOrder
  )
  const { bpmEnvelope, bpmEnvelopeDurationSec, gridPhaseOffsetSec = 0 } = tempo
  const bpm = bpmEnvelope[0]?.bpm ?? 120
  const grid = createMixtapeMasterGrid({
    points: bpmEnvelope,
    phaseOffsetSec: gridPhaseOffsetSec,
    fallbackBpm: bpm
  })
  const sources = tracks.map((t) => mixSource(t, input.resolveSourceDuration(t)))
  const windows = new Map<string, StudioSourceWindow | undefined>(
    tracks.map((t) => [t.id, t.studioSourceWindow])
  )
  const rows: MixtapeCueOverlapRow[] = tracks.map((t, i) => ({
    id: t.id,
    title: t.title,
    previousStartSec: t.startSec,
    startSec: t.startSec ?? 0,
    inSec: t.studioSourceWindow?.startSec ?? 0,
    outSec: t.studioSourceWindow?.endSec ?? sources[i].duration,
    durationSec: 0,
    missingStart: false,
    missingEnd: false,
    error: t.fileMissing || !(sources[i].duration > 0) ? 'duration' : null
  }))
  // Locks anchor absolute time. Preserve the timeline up to the last such anchor.
  // With a flat master clock, manually edited neighbours may slide together without
  // stretching their local automation. Samples remain fixed at their project times.
  const fixed = bpmEnvelope.every((p) => p.bpm === bpm)
  const edits = tracks.map(
    (t, i) =>
      hasStudioSourceTailEdits(t, tracks[i + 1]?.id) ||
      !!t.studioCuts?.length ||
      !!t.studioTrackBlocks?.length ||
      !!t.studioVst?.length ||
      protectedIds.has(t.id)
  )
  let anchor = -1
  tracks.forEach((t, i) => {
    if (t.positionLockIds?.length || protectedIds.has(t.id) || (!fixed && edits[i])) anchor = i
  })
  const lane = (i: number) => tracks[i].laneIndex ?? i % 2
  function keepReason(i: number) {
    if (i <= anchor + 1) return 'anchor'
    if (edits[i] || edits[i - 1]) return 'edit'
    if (lane(i) === lane(i - 1)) return 'lane'
    if (
      settings.personal?.stems &&
      (!hasStudioStemAssets(tracks[i - 1]) || !hasStudioStemAssets(tracks[i]))
    )
      return 'stems'
  }
  const changed = new Set<string>()
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1],
      row = rows[i]
    const a = sources[i - 1],
      b = sources[i]
    const keep = keepReason(i)
    if (keep) {
      row.keepReason = keep
      // When the preceding head was trimmed, keep this handoff at the
      // same outgoing source beat, not the old distance from the new head.
      const oldOrigin = tracks[i - 1].startSec ?? 0
      const offset = grid.mapSecToBeats(tracks[i].startSec ?? 0) - grid.mapSecToBeats(oldOrigin)
      const headShift = prev.join
        ? a.clock.beatAt(prev.inSec) -
          a.clock.beatAt(tracks[i - 1].studioSourceWindow?.startSec ?? 0)
        : 0
      row.startSec =
        prev.startSec === oldOrigin && !headShift
          ? (tracks[i].startSec ?? 0)
          : round(grid.mapBeatsToSec(grid.mapSecToBeats(prev.startSec) + offset - headShift))
      continue
    }
    const join = chooseStudioJoin(a, b, settings)
    row.join = join
    if (
      !join ||
      prev.error ||
      row.error ||
      join.out <= prev.inSec ||
      (join.into >= row.outSec && i === rows.length - 1)
    ) {
      row.error ??= 'cueOrder'
      continue
    }
    const before = readStudioSourceWindow({ startSec: prev.inSec, endSec: join.end })
    const after = readStudioSourceWindow({
      startSec: join.into,
      endSec: i === rows.length - 1 || keepReason(i + 1) ? windows.get(row.id)?.endSec : undefined
    })
    if (!before || !after) {
      row.error = 'cueOrder'
      continue
    }
    const beat =
      grid.mapSecToBeats(prev.startSec) + a.clock.beatAt(join.out) - a.clock.beatAt(prev.inSec)
    row.startSec = round(grid.mapBeatsToSec(beat))
    row.inSec = join.into
    prev.outSec = join.out
    windows.set(prev.id, before)
    windows.set(row.id, after)
    changed.add(prev.id)
    changed.add(row.id)
  }

  const tempoPlan =
    input.sync === undefined
      ? undefined
      : harmonizeTempo({
          sync: input.sync,
          rows,
          tempo,
          tracks,
          windows,
          duration: input.resolveSourceDuration
        })
  let durationSec = 0
  for (const [i, row] of rows.entries()) {
    if (!changed.has(row.id)) row.keepIn = row.keepOut = true
    if (row.error) continue
    const track = tracks[i]
    const runtime = buildTrackRuntimeTempoSnapshot({
      track: { ...track, startSec: row.startSec, studioSourceWindow: windows.get(row.id) },
      sourceDurationSec: sources[i].duration,
      previewClock: tempoPlan
        ? {
            ...tempo,
            freeTempoPairs: [],
            bpmEnvelope: tempoPlan.profiles.get(track.id)?.points ?? bpmEnvelope
          }
        : tempo
    })
    row.durationSec = Math.min(runtime.durationSec, track.mixOutSec ?? Infinity)
    const end = row.startSec + row.durationSec
    if (!Number.isFinite(end) || row.durationSec <= 0 || row.startSec < 0) row.error = 'duration'
    if (row.join) {
      const prev = rows[i - 1]
      const outEnd = prev.startSec + prev.durationSec
      const deck = tempoPlan?.profiles.get(prev.id)
      const clock = deck && tempoPlan ? tempoPlan.grid(deck.points) : grid
      if (
        outEnd > end + 0.001 ||
        Math.abs(
          clock.mapSecToBeats(outEnd) - clock.mapSecToBeats(row.startSec) - row.join.bars * 4
        ) > 0.01
      )
        row.error = 'cueOrder'
    }
    // Do not create a triple overlap, collide with a previous lane, or move
    // a protected join under newly revealed audio.
    if (
      i > 0 &&
      (row.join || rows[i - 1].join) &&
      (row.startSec <= rows[i - 1].startSec ||
        (i > 1 && row.startSec < rows[i - 2].startSec + rows[i - 2].durationSec - 0.001))
    )
      row.error = 'cueOrder'
    durationSec = Math.max(durationSec, end)
  }
  const ready =
    validMixSettings(settings) &&
    bpmEnvelope.length >= 2 &&
    bpmEnvelopeDurationSec > 0 &&
    rows.length >= 2 &&
    !rows.some((r) => r.error)
  const entries = ready
    ? buildStudioArrangementEntries({
        tracks,
        rows,
        bpm,
        hasLocks: true,
        bpmEnvelope,
        gridPhaseOffsetSec,
        startCue: 'start',
        protectedIds,
        mixWindows: windows,
        mix: settings
      })
    : []
  const unchanged =
    ready &&
    (!tempoPlan || JSON.stringify(tempoPlan.before) === JSON.stringify(tempoPlan.after)) &&
    entries.every(
      (entry, i) =>
        Math.abs(entry.startSec - (tracks[i].startSec ?? 0)) < 0.0001 &&
        entry.studioSourceWindow === undefined &&
        !entry.initialAutomation &&
        !entry.initialFx
    )
  return {
    ...(tempoPlan && { tempoPlan }),
    trackCount: tracks.length,
    rows,
    hasLocks: anchor >= 0,
    unchanged,
    durationSec,
    valid: ready && !unchanged,
    missingStartCount: 0,
    missingEndCount: 0,
    snapshot: {
      entries,
      bpmEnvelope: bpmEnvelope.map((p) => ({ ...p })),
      bpmEnvelopeDurationSec,
      gridPhaseOffsetSec
    }
  }
}
