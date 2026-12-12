import { moveFields, eqMoveFields, type AutomationChange } from '@shared/mixtapeTransitionMove'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM } from './gainEnvelope'
import { fitSwap, studioHandoffStyle } from './studioHandoffStyle'
import { resizeTrackAutomation } from './transitionResize'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { masterClock } from './timelineBeatNavigation'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack, MixtapeProjectBpmEnvelopeSnapshot } from './types'

// Preset curves and both edges of each swap follow the musical clock. Handwritten
// lanes outside that preset keep the times the user placed them at.
export function retimeHandoffPreset(
  row: TransitionDirectoryRow,
  before: MixtapeProjectBpmEnvelopeSnapshot,
  after: MixtapeProjectBpmEnvelopeSnapshot,
  nextBoundary: number,
  durationOf: (track: MixtapeTrack) => number
): AutomationChange[] | null {
  const old = studioHandoffStyle(row, durationOf, before)
  const method = old?.identify()
  if (!old || (!method && !old.swaps.length)) return []
  const fields = method
    ? (['volumeEnvelope', ...eqMoveFields] as const)
    : old.swaps.map(({ param }) => MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param])
  const rows = row.items.map((item) => {
    const track = { ...item.track, startSec: item.startSec }
    const measure = (previewClock: MixtapeProjectBpmEnvelopeSnapshot) => {
      const rt = buildTrackRuntimeTempoSnapshot({
        track,
        sourceDurationSec: durationOf(track),
        previewClock
      })
      return {
        start: item.startSec,
        duration: rt.durationSec,
        base: rt.baseDurationSec,
        cuts: rt.timeMapInput.localCuts
      }
    }
    return { item: { ...item, track }, from: measure(before), to: measure(after) }
  })
  const next = {
    ...row,
    items: rows.map((r) => r.item),
    end: Math.min(
      nextBoundary,
      ...rows.map(
        ({ item, to }) => to.start + Math.min(to.duration, item.track.mixOutSec ?? Infinity)
      )
    )
  }
  const first = masterClock(0, before.bpmEnvelope)!,
    last = masterClock(0, after.bpmEnvelope)!
  const begin = first.beatAt(row.start),
    count = first.beatAt(row.end) - begin
  const target = last.beatAt(next.start),
    newBeats = last.beatAt(next.end) - target
  if (!(newBeats > 0 && count > 0)) return null
  for (const { item, from, to } of rows) {
    const selected = { ...item.track }
    for (const field of moveFields) if (!fields.some((f) => f === field)) delete selected[field]
    const warp = resizeTrackAutomation(selected, from, to, row, next, (s) =>
      last.timeAt(target + ((first.beatAt(s) - begin) / count) * newBeats)
    )
    if (!warp) return null
    for (const edit of warp) Object.assign(item.track, { [edit.field]: edit.after })
  }
  const projected = studioHandoffStyle(next, durationOf, after)!
  const timing = (t: typeof old.timing) => fitSwap(t, old.beats, projected.beats, false)
  const edits = method
    ? projected.plan(
        method.style,
        method.strength,
        method.style === 'bassSwap' ? timing(old.timing) : undefined
      )
    : []
  if (!edits) return null
  if (!method) {
    for (const swap of old.swaps)
      if (!projected.planSwap(swap.param, timing(swap.timing), swap.strength, edits)) return null
  }
  for (const edit of edits)
    Object.assign(next.items.find((i) => i.track.id === edit.id)!.track, {
      [edit.field]: edit.after
    })
  const changes: AutomationChange[] = []
  row.items.forEach(({ track }, i) => {
    for (const field of fields) {
      const original = track[field] ?? [],
        updated = next.items[i].track[field] ?? []
      if (JSON.stringify(original) !== JSON.stringify(updated))
        changes.push({ id: track.id, field, before: original, after: updated })
    }
  })
  return changes
}
