import { echoTailEnd, type EchoOut } from '@shared/mixtapeEchoOut'
import type { MashupAutomation } from '@shared/mixtapeMashupTrack'
import { rhythmFields } from '@shared/mixtapeRhythmFx'
import { roundSampleSec } from '@shared/mixtapeSampleClips'
import type { MixtapeTrack } from './types'

// Effects use performed timeline seconds, including repeats. Keep enough audio before an exit
// for its delay tap, two-beat roll or brake to read the original notes.
export function mashupEffectStart(
  track: MixtapeTrack,
  echoes: EchoOut[],
  intended: number,
  newBeat: number
) {
  const intervals = [
    ...(track.filterOuts ?? []),
    ...(track.pumpRanges ?? []),
    ...(track.riserRanges ?? []),
    ...echoes.map((r) => ({
      startSec: Math.max(
        0,
        r.startSec - Math.max(r.beatSec, newBeat) * (r.kind === 'roll' ? 2 : 1)
      ),
      endSec: Math.max(r.endSec, echoTailEnd([r], r.startSec))
    }))
  ]
  let from = roundSampleSec(intended)
  for (const range of intervals.sort((a, b) => b.startSec - a.startSec)) {
    if (range.startSec < from && range.endSec > from) from = roundSampleSec(range.startSec)
  }
  return from
}

export function mashupSourceEffects(
  track: MixtapeTrack,
  echoes: EchoOut[],
  from: number,
  end: number,
  newBeat: number
) {
  const effects: MashupAutomation = {}
  const included = (r: { startSec: number }) => r.startSec >= from && r.startSec < end
  const shift = (t: number) => roundSampleSec(t - from)
  for (const field of rhythmFields) {
    const ranges = track[field]?.filter(included)
    if (ranges?.length)
      effects[field] = ranges.map((r) => ({
        ...r,
        startSec: shift(r.startSec),
        endSec: shift(r.endSec)
      }))
  }
  const filters = track.filterOuts?.filter(included)
  if (filters?.length)
    effects.filterOuts = filters.map((r) => ({
      startSec: shift(r.startSec),
      cutSec: shift(r.cutSec),
      endSec: shift(r.endSec)
    }))
  // An exit can sample its preceding beat before the end of the cropped audio.
  const exits = echoes.filter(
    (r) => r.startSec >= from && r.startSec - newBeat * (r.kind === 'roll' ? 2 : 1) < end
  )
  if (exits.length)
    effects.echoOuts = exits.map((r) => ({
      ...r,
      startSec: shift(r.startSec),
      endSec: shift(r.endSec),
      beatSec: Math.min(shift(r.startSec), roundSampleSec(newBeat))
    }))
  return effects
}
