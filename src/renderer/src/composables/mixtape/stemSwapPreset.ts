import { resolveTrackOverlap } from './trackOverlap'
import { presetEnvelope, type TransitionRange } from './transitionPresets'
import type { MixtapeWaveformStemId, MixtapeGainPoint, TimelineTrackLayout } from './types'

export type StemSwapTarget = {
  outgoing: TimelineTrackLayout
  incoming: TimelineTrackLayout
  start: number
  end: number
  beat: number
  overlap?: TransitionRange
}

export function resolveStemSwapTarget(
  layout: TimelineTrackLayout[],
  trackId: string,
  time: number,
  durationOf: (item: TimelineTrackLayout) => number,
  beatsOf: (item: TimelineTrackLayout, duration: number) => number[]
): StemSwapTarget | null {
  const overlap = resolveTrackOverlap(layout, trackId, time, durationOf)
  if (!overlap || overlap.items.length !== 2) return null
  const {
    start,
    end,
    items: [outgoing, incoming]
  } = overlap
  // Both sides need enough room for two distinct, persisted envelope timestamps.
  const beats = beatsOf(outgoing, durationOf(outgoing)).filter(
    (beat) => beat > start + 0.0002 && beat < end - 0.0002
  )
  if (!beats.length) return null
  const beat = beats.reduce((a, b) => (Math.abs(a - time) <= Math.abs(b - time) ? a : b))
  return { outgoing, incoming, start, end, beat, overlap: { start, end } }
}

export function applyStemSwapToEnvelope(
  stem: MixtapeWaveformStemId,
  points: MixtapeGainPoint[],
  duration: number,
  target: StemSwapTarget,
  outgoing: boolean
) {
  const item = outgoing ? target.outgoing : target.incoming
  return presetEnvelope(
    'cut',
    {
      ...target,
      outgoing: target.outgoing.track.id,
      incoming: target.incoming.track.id,
      pivot: target.beat,
      fadeStart: target.beat,
      fadeEnd: target.beat
    },
    outgoing,
    item.startSec,
    duration,
    points,
    stem,
    'cut'
  )
}
