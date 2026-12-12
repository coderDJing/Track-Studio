import type { VstSlot, VstRange } from '@shared/mixtapeVst'
import type { MixtapeTrack } from './types'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createTrackTimeMap } from './trackTimeMapFactory'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { vstMotionRange } from './useVstFavorites'

type Snapshot = ReturnType<typeof buildTrackRuntimeTempoSnapshot>
function sourceSections(snap: Snapshot) {
  const base = createTrackTimeMap({
    ...snap.timeMapInput,
    localCuts: undefined,
    loopSegment: undefined,
    loopSegments: undefined
  })
  const sections = buildMixtapeTrackLoopSections(
    snap.baseDurationSec,
    snap.track.loopSegments ?? snap.track.loopSegment,
    snap.timeMapInput.localCuts
  )
  return { base, sections }
}

// A single file second can occur repeatedly. Keep the ruler, preview transport
// and drag handles on the pass selected in the overview rather than the first.
export function vstOccurrenceMap(snap: Snapshot, local?: number) {
  if (local === undefined || !(snap.track.loopSegment || snap.track.loopSegments?.length))
    return snap.timeMap
  const { base, sections } = sourceSections(snap)
  const pass = sections.find((s) => s.displayStartSec <= local && local < s.displayEndSec)
  if (!pass) return snap.timeMap
  return {
    ...snap.timeMap,
    mapSourceToLocal(sec: number) {
      const at = base.mapSourceToLocal(sec)
      if (at < pass.baseStartSec || at > pass.baseEndSec) return snap.timeMap.mapSourceToLocal(sec)
      return pass.displayStartSec + (at - pass.baseStartSec)
    }
  }
}

// A rack is stored in file seconds. Expand only the audible occurrences of
// each gesture. A static full-track processor belongs in the deck menu alone.
export function trackVstSpans(
  track: MixtapeTrack,
  start: number,
  duration: number,
  sourceDurationSec: number
) {
  const slots = track.studioVst ?? []
  const entries = slots.map((slot, index) => ({ slot, index, spans: [] as VstRange[] }))
  if (!entries.length || !(duration > 0) || !(sourceDurationSec > 0)) return entries
  const snap = buildTrackRuntimeTempoSnapshot({
    track: { ...track, startSec: start },
    sourceDurationSec
  })
  const { base, sections } = sourceSections(snap)
  for (const { slot, spans } of entries) {
    const range = slot.range ?? vstMotionRange(slot.lanes)
    if (!range) continue
    const a = base.mapSourceToLocal(range.start),
      b = base.mapSourceToLocal(range.end)
    for (const section of sections) {
      const offset = section.displayStartSec - section.baseStartSec
      const left = Math.max(a, section.baseStartSec) + offset
      const right = Math.min(duration, Math.min(b, section.baseEndSec) + offset)
      if (right - left < 1e-6) continue
      const prev = spans.at(-1)
      if (prev && Math.abs(prev.end - start - left) < 1e-6) prev.end = start + right
      else spans.push({ start: start + left, end: start + right })
    }
  }
  return entries
}

export function primaryVstLane(slot: VstSlot) {
  return slot.lanes.find((l) => vstMotionRange([l]))?.id ?? slot.lanes[0]?.id
}
