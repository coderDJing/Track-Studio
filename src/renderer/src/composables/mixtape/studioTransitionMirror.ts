import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, normalizeMixEnvelopePoints } from './gainEnvelope'
import { cloneEnvelope, replaceEnvelopeRange, sliceEnvelope } from './gainEnvelopeEditing'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeEnvelopeParamId, MixtapeTrack } from './types'

export function buildTransitionCurveMirrorChanges(
  row: TransitionDirectoryRow,
  param: MixtapeEnvelopeParamId,
  durationOf: (track: MixtapeTrack) => number
): AutomationChange[] {
  if (row.items.length !== 2 || !(row.end > row.start)) return []
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
  const changes: AutomationChange[] = []

  for (const item of row.items) {
    const duration = durationOf(item.track)
    if (!(duration > 0)) continue
    const left = Math.max(0, Math.min(duration, row.start - item.startSec))
    const right = Math.max(0, Math.min(duration, row.end - item.startSec))
    if (right - left < 0.05) continue

    const before = cloneEnvelope(item.track[field] ?? [])
    const normalized = normalizeMixEnvelopePoints(param, before, duration)
    const section = sliceEnvelope(param, normalized, left, right)
    if (section.length < 2) continue

    const mirrored = section
      .map((point) => ({
        ...point,
        sec: Number((left + right - point.sec).toFixed(4))
      }))
      .sort((a, b) => a.sec - b.sec)

    const merged = normalizeMixEnvelopePoints(
      param,
      replaceEnvelopeRange(param, normalized, left, right, mirrored, duration),
      duration
    )
    if (JSON.stringify(before) !== JSON.stringify(merged)) {
      changes.push({ id: item.track.id, field, before, after: merged })
    }
  }

  return changes
}
