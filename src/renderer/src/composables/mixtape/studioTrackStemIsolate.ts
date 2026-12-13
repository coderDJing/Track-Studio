import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  normalizeMixEnvelopePoints,
  sampleMixEnvelopeAtSec
} from './gainEnvelope'
import { cloneEnvelope } from './gainEnvelopeEditing'
import type { MixtapeTrack } from './types'

export type TrackStemIsolateMode = 'full' | 'acapella' | 'instrumental' | 'noDrums'

const STEMS = ['vocal', 'drums', 'bass', 'inst'] as const
const SILENT_GAIN = 0.0001
const PHRASE_RAMP_SEC = 0.08

const MODE_GAINS: Record<TrackStemIsolateMode, Record<(typeof STEMS)[number], number>> = {
  full: { vocal: 1, drums: 1, bass: 1, inst: 1 },
  acapella: { vocal: 1, drums: SILENT_GAIN, bass: SILENT_GAIN, inst: SILENT_GAIN },
  instrumental: { vocal: SILENT_GAIN, drums: 1, bass: 1, inst: 1 },
  noDrums: { vocal: 1, drums: SILENT_GAIN, bass: 1, inst: 1 }
}

function isFlatAt(
  track: MixtapeTrack,
  stem: (typeof STEMS)[number],
  targetGain: number,
  durationSec: number
): boolean {
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]
  const raw = track[field]
  if (!raw || raw.length === 0) return targetGain >= 0.99
  const points = normalizeMixEnvelopePoints(stem, raw, durationSec)
  if (!points.length) return targetGain >= 0.99
  return points.every((p) =>
    targetGain < 0.05 ? p.gain <= 0.02 : Math.abs(p.gain - targetGain) <= 0.02
  )
}

export function detectTrackStemIsolateMode(
  track: MixtapeTrack,
  durationSec: number
): TrackStemIsolateMode | 'custom' {
  for (const mode of ['full', 'acapella', 'instrumental', 'noDrums'] as const) {
    const gains = MODE_GAINS[mode]
    if (STEMS.every((stem) => isFlatAt(track, stem, gains[stem], durationSec))) {
      return mode
    }
  }
  return 'custom'
}

export function buildTrackStemIsolateChanges(
  track: MixtapeTrack,
  mode: TrackStemIsolateMode,
  durationSec: number
): AutomationChange[] {
  if (!(durationSec > 0)) return []
  const gains = MODE_GAINS[mode]
  const endSec = Number(durationSec.toFixed(4))
  const changes: AutomationChange[] = []
  for (const stem of STEMS) {
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]
    const before = cloneEnvelope(track[field] ?? [])
    const targetGain = gains[stem]
    const after =
      targetGain >= 0.99
        ? []
        : [
            { sec: 0, gain: targetGain },
            { sec: endSec, gain: targetGain }
          ]
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({ id: track.id, field, before, after })
    }
  }
  return changes
}

export function buildPhraseStemIsolateChanges(
  track: MixtapeTrack,
  mode: TrackStemIsolateMode,
  rawStartSec: number,
  rawEndSec: number,
  durationSec: number
): AutomationChange[] {
  if (!(durationSec > 0)) return []
  const startSec = Math.max(0, Math.min(durationSec, rawStartSec))
  const endSec = Math.max(0, Math.min(durationSec, rawEndSec))
  if (endSec - startSec < 0.05) return []
  const ramp = Math.min(PHRASE_RAMP_SEC, (endSec - startSec) / 4)
  const enterSec = Number(Math.max(0, startSec - ramp).toFixed(4))
  const innerStartSec = Number(startSec.toFixed(4))
  const innerEndSec = Number(endSec.toFixed(4))
  const exitSec = Number(Math.min(durationSec, endSec + ramp).toFixed(4))
  const gains = MODE_GAINS[mode]
  const changes: AutomationChange[] = []

  for (const stem of STEMS) {
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]
    const before = cloneEnvelope(track[field] ?? [])
    const normalized = normalizeMixEnvelopePoints(stem, before, durationSec)
    const enterGain = sampleMixEnvelopeAtSec(stem, normalized, enterSec)
    const exitGain = sampleMixEnvelopeAtSec(stem, normalized, exitSec)
    const targetGain = gains[stem]
    const preserved = normalized.filter((p) => p.sec < enterSec - 0.001 || p.sec > exitSec + 0.001)
    const inserted = [
      { sec: enterSec, gain: enterGain },
      { sec: innerStartSec, gain: targetGain },
      { sec: innerEndSec, gain: targetGain },
      { sec: exitSec, gain: exitGain }
    ]
    const merged = normalizeMixEnvelopePoints(
      stem,
      [...preserved, ...inserted].sort((a, b) => a.sec - b.sec),
      durationSec
    )
    const isAllUnity = merged.every((p) => Math.abs(p.gain - 1) <= 0.002)
    const after = isAllUnity ? [] : merged
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({ id: track.id, field, before, after })
    }
  }
  return changes
}
