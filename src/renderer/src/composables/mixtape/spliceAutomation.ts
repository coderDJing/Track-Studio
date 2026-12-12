import type { MixtapeEnvelopeParamId, MixtapeGainPoint, MixtapeMuteSegment } from './types'
import type { resolveMixtapeTrackLoopTileSections } from './mixtapeTrackLoop'
import { sliceEnvelope, replaceEnvelopeRange } from './gainEnvelopeEditing'
import { normalizeMixEnvelopePoints } from './gainEnvelope'
import { normalizeVolumeMuteSegments } from './volumeMuteSegments'

type Sections = ReturnType<typeof resolveMixtapeTrackLoopTileSections>
const round = (sec: number) => Number(sec.toFixed(4))
const shift = (points: MixtapeGainPoint[], delta: number) =>
  points.map((p) => ({ ...p, sec: round(p.sec + delta) }))

// Keep the automation on its original audio. The two sides of a splice can have different gains.
export function spliceEnvelope(
  param: MixtapeEnvelopeParamId,
  raw: unknown,
  base: number,
  sections: Sections
) {
  const source = normalizeMixEnvelopePoints(param, raw, base)
  const pieces = sections.map((s) =>
    shift(
      sliceEnvelope(param, source, s.baseStartSec, s.baseEndSec),
      s.displayStartSec - s.baseStartSec
    )
  )
  const points = normalizeMixEnvelopePoints(
    param,
    pieces.flat(),
    sections.at(-1)?.displayEndSec ?? 0
  )
  function toSource(next: MixtapeGainPoint[]) {
    let result = source
    for (const s of sections) {
      const was = sliceEnvelope(param, points, s.displayStartSec, s.displayEndSec)
      const now = sliceEnvelope(param, next, s.displayStartSec, s.displayEndSec)
      if (JSON.stringify(was) === JSON.stringify(now)) continue
      result = replaceEnvelopeRange(
        param,
        result,
        s.baseStartSec,
        s.baseEndSec,
        shift(now, s.baseStartSec - s.displayStartSec),
        base
      )
    }
    return normalizeMixEnvelopePoints(param, result, base)
  }
  return { points, toSource, base, source }
}

function sliceMutes(ranges: MixtapeMuteSegment[], start: number, end: number, delta: number) {
  return ranges.flatMap((r) => {
    const a = Math.max(start, r.startSec),
      b = Math.min(end, r.endSec)
    return b > a ? [{ startSec: round(a + delta), endSec: round(b + delta) }] : []
  })
}
export function spliceMutes(raw: unknown, base: number, sections: Sections) {
  const source = normalizeVolumeMuteSegments(raw, base)
  const segments = normalizeVolumeMuteSegments(
    sections.flatMap((s) =>
      sliceMutes(source, s.baseStartSec, s.baseEndSec, s.displayStartSec - s.baseStartSec)
    )
  )
  function toSource(next: MixtapeMuteSegment[]) {
    let result = source
    for (const s of sections) {
      const was = sliceMutes(segments, s.displayStartSec, s.displayEndSec, 0)
      const now = sliceMutes(next, s.displayStartSec, s.displayEndSec, 0)
      if (JSON.stringify(was) === JSON.stringify(now)) continue
      result = normalizeVolumeMuteSegments(
        [
          ...sliceMutes(result, 0, s.baseStartSec, 0),
          ...sliceMutes(
            now,
            s.displayStartSec,
            s.displayEndSec,
            s.baseStartSec - s.displayStartSec
          ),
          ...sliceMutes(result, s.baseEndSec, base, 0)
        ],
        base
      )
    }
    return result
  }
  return { segments, toSource }
}
