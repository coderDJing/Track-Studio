import { mixtapeEnvelopeTimeRatio } from '@shared/mixtapeEnvelopeBend'
import { normalizeMixEnvelopePoints } from '@renderer/composables/mixtape/gainEnvelope'
import { clampNumber } from '@renderer/composables/mixtape/gainEnvelopeEditorGrid'
import type {
  MixtapeEnvelopeParamId,
  MixtapeGainPoint,
  MixtapeMuteSegment
} from '@renderer/composables/mixtape/types'

export const STEM_SEGMENT_MUTE_GAIN = 0.0001
export const STEM_SEGMENT_ACTIVE_GAIN = 1
export const STEM_SEGMENT_MUTE_THRESHOLD = 0.5

export const buildStemEnvelopeBySegments = (
  param: MixtapeEnvelopeParamId,
  durationSec: number,
  segments: MixtapeMuteSegment[]
): MixtapeGainPoint[] => {
  const safeDuration = Math.max(0, Number(durationSec) || 0)
  if (!safeDuration) {
    return normalizeMixEnvelopePoints(param, [{ sec: 0, gain: STEM_SEGMENT_ACTIVE_GAIN }], 0)
  }
  const epsilon = 0.0001
  const events = segments
    .flatMap((segment) => {
      const safeStart = clampNumber(Number(segment.startSec) || 0, 0, safeDuration)
      const safeEnd = clampNumber(Number(segment.endSec) || 0, 0, safeDuration)
      if (safeEnd - safeStart <= epsilon) return []
      return [
        { sec: Number(safeStart.toFixed(4)), delta: 1 },
        { sec: Number(safeEnd.toFixed(4)), delta: -1 }
      ]
    })
    .sort((left, right) => {
      if (Math.abs(left.sec - right.sec) > epsilon) return left.sec - right.sec
      return right.delta - left.delta
    })

  let cursor = 0
  let depth = 0
  while (cursor < events.length && events[cursor].sec <= epsilon) {
    depth = Math.max(0, depth + events[cursor].delta)
    cursor += 1
  }

  const points: MixtapeGainPoint[] = [
    { sec: 0, gain: depth > 0 ? STEM_SEGMENT_MUTE_GAIN : STEM_SEGMENT_ACTIVE_GAIN }
  ]

  while (cursor < events.length) {
    const sec = events[cursor].sec
    if (sec >= safeDuration - epsilon) break
    const beforeGain = depth > 0 ? STEM_SEGMENT_MUTE_GAIN : STEM_SEGMENT_ACTIVE_GAIN
    const last = points[points.length - 1]
    if (!last || Math.abs(last.sec - sec) > epsilon || Math.abs(last.gain - beforeGain) > epsilon) {
      points.push({ sec: Number(sec.toFixed(4)), gain: beforeGain })
    }
    while (cursor < events.length && Math.abs(events[cursor].sec - sec) <= epsilon) {
      depth = Math.max(0, depth + events[cursor].delta)
      cursor += 1
    }
    const afterGain = depth > 0 ? STEM_SEGMENT_MUTE_GAIN : STEM_SEGMENT_ACTIVE_GAIN
    if (Math.abs(afterGain - beforeGain) > epsilon) {
      points.push({ sec: Number(sec.toFixed(4)), gain: afterGain })
    }
  }

  const tailGain = depth > 0 ? STEM_SEGMENT_MUTE_GAIN : STEM_SEGMENT_ACTIVE_GAIN
  points.push({
    sec: Number(safeDuration.toFixed(4)),
    gain: tailGain
  })
  return normalizeMixEnvelopePoints(param, points, safeDuration)
}

// Read normalized envelope points in track time. Visible grid density only controls editing.
export const readStemMuteIntervals = (points: readonly MixtapeGainPoint[]) => {
  const intervals: MixtapeMuteSegment[] = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (b.sec <= a.sec) continue
    const muteA = a.gain <= STEM_SEGMENT_MUTE_THRESHOLD
    const muteB = b.gain <= STEM_SEGMENT_MUTE_THRESHOLD
    if (!muteA && !muteB) continue
    let startSec = a.sec
    let endSec = b.sec
    if (muteA !== muteB) {
      const fraction = mixtapeEnvelopeTimeRatio(a, b, STEM_SEGMENT_MUTE_THRESHOLD)
      const crossing = a.sec + fraction * (b.sec - a.sec)
      if (muteA) endSec = crossing
      else startSec = crossing
    }
    if (endSec <= startSec) continue
    const last = intervals.at(-1)
    if (last?.endSec === startSec) last.endSec = endSec
    else intervals.push({ startSec, endSec })
  }
  return intervals
}
