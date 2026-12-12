import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, normalizeMixEnvelopePoints } from './gainEnvelope'
import { cloneEnvelope, replaceEnvelopeRange, sliceEnvelope } from './gainEnvelopeEditing'
import { resolveMixtapeTrackLoopTileSections } from './mixtapeTrackLoop'
import type { MixtapeTrack, MixtapeEnvelopeParamId } from './types'

type Region = Parameters<typeof resolveMixtapeTrackLoopTileSections>[0]

function sourceSpans(region: Region) {
  const spans: { start: number; end: number }[] = []
  // Repeated loop passes share one envelope. Merge only touching source intervals,
  // keeping material hidden behind cuts intact.
  const sections = resolveMixtapeTrackLoopTileSections(region).sort(
    (a, b) => a.baseStartSec - b.baseStartSec
  )
  for (const section of sections) {
    const start = Number(section.baseStartSec.toFixed(4))
    const end = Number(section.baseEndSec.toFixed(4))
    if (end <= start) continue
    const last = spans.at(-1)
    if (last && start <= last.end) last.end = Math.max(last.end, end)
    else spans.push({ start, end })
  }
  return spans
}

export function clearStudioCurves(track: MixtapeTrack, region?: Region) {
  const changes: AutomationChange[] = []
  const spans = region && sourceSpans(region)
  const params = Object.keys(MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM) as MixtapeEnvelopeParamId[]
  for (const param of params) {
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
    const stored = track[field]
    if (!stored?.length) continue
    const before = cloneEnvelope(stored)
    if (!region || !spans) {
      changes.push({ id: track.id, field, before, after: [] })
      continue
    }
    const duration = Number(region.baseDurationSec.toFixed(4))
    let points = normalizeMixEnvelopePoints(param, before, duration)
    let touched = false
    for (const { start, end } of spans) {
      if (sliceEnvelope(param, points, start, end).every((p) => p.gain === 1)) continue
      points = replaceEnvelopeRange(
        param,
        points,
        start,
        end,
        [
          { sec: start, gain: 1 },
          { sec: end, gain: 1 }
        ],
        duration
      )
      touched = true
    }
    if (touched) {
      const after = points.every((p) => p.gain === 1) ? [] : points
      changes.push({ id: track.id, field, before, after })
    }
  }
  return changes
}
