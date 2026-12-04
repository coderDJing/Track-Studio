import { roundSampleSec } from '@shared/mixtapeSampleClips'
import { mashupMuteFields, type MashupAutomation } from '@shared/mixtapeMashupTrack'
import { mergeTrackRanges } from '@shared/mixtapeVocalOnly'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  normalizeMixEnvelopePoints,
  sampleMixEnvelopeAtSec
} from './gainEnvelope'
import type { MixtapeTrack, MixtapeEnvelopeParamId, MixtapeGainPoint } from './types'

type Section = {
  baseStartSec: number
  baseEndSec: number
  displayStartSec: number
  displayEndSec: number
}

// Rebase the editable points themselves, including their interpolated values at both cuts.
// A rendered repeat gets its original points again each time that part is heard.
export function mashupSourceAutomation(
  track: MixtapeTrack,
  sections: Section[],
  from: number
): MashupAutomation {
  const automation: MashupAutomation = {}
  for (const param of Object.keys(
    MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM
  ) as MixtapeEnvelopeParamId[]) {
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
    if (!track[field]?.length) continue
    const original = normalizeMixEnvelopePoints(param, track[field])
    const points: MixtapeGainPoint[] = []
    const append = (sec: number, gain: number) => {
      const prev = points.at(-1)
      if (prev?.sec !== sec || prev.gain !== gain) points.push({ sec, gain })
    }
    for (const section of sections) {
      const a = roundSampleSec(section.baseStartSec),
        b = roundSampleSec(section.baseEndSec)
      const at = (sec: number) => roundSampleSec(section.displayStartSec - from + sec - a)
      // Take the right side at entry and the left side at exit. The next tile may
      // jump back to another part of the song, producing two values at the same time.
      const startGain = original.filter((p) => p.sec === a).at(-1)?.gain
      append(at(a), startGain ?? sampleMixEnvelopeAtSec(param, original, a))
      for (const point of original)
        if (point.sec > a && point.sec < b) append(at(point.sec), point.gain)
      const endGain = original.find((p) => p.sec === b)?.gain
      append(at(b), endGain ?? sampleMixEnvelopeAtSec(param, original, b))
    }
    automation[field] =
      param === 'gain' ? points.map(({ sec, gain }) => ({ sec, gain: gain * 0.7 })) : points
  }
  for (const field of mashupMuteFields) {
    if (!track[field]?.length) continue
    const slices = sections.flatMap((s) =>
      track[field]!.flatMap((r) => {
        const start = Math.max(r.startSec, s.baseStartSec),
          end = Math.min(r.endSec, s.baseEndSec)
        const offset = s.displayStartSec - from - s.baseStartSec
        return end > start
          ? [{ startSec: roundSampleSec(start + offset), endSec: roundSampleSec(end + offset) }]
          : []
      })
    )
    if (slices.length) automation[field] = mergeTrackRanges(slices)
  }
  return automation
}
