import {
  studioBeatEffects,
  defaultFxPeriod,
  type StudioTransitionEffect,
  type StudioFxPoint
} from '@shared/mixtapeStudioTransitionFx'
import { masterClock, type transitionMusicalClock } from './timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from './mixtapeGlobalTempoState'

type Clock = ReturnType<typeof transitionMusicalClock>
const phaseClock = (clock: Clock) => masterClock(mixtapeGlobalTempoPhaseOffsetSec.value) ?? clock

// Preview, recording and offline rendering need the same phase even when a block
// starts partway through a cycle, or its source has a different tempo.
export function studioFxGrid(
  clock: Clock,
  start: number,
  end: number,
  group: StudioTransitionEffect[]
) {
  const beats: number[] = []
  if (!group.includes('pump') && !studioBeatEffects.some((effect) => group.includes(effect)))
    return { beats }
  const phase = phaseClock(clock)
  const beatOrigin = Math.floor(phase.beatAt(start))
  const lastBeat = Math.ceil(phase.beatAt(end)) + 1
  for (let beat = beatOrigin; beat <= lastBeat; beat++) beats.push(phase.timeAt(beat))
  return { beats, ...(group.includes('trans') && { beatOrigin }) }
}

// Shade open portions of each cycle under the editable curve. Intersect linear
// width segments with the rising phase rather than assuming a fixed duty cycle.
export function transGatePath(
  { clock, origin, length }: { clock: Clock; origin: number; length: number },
  points: StudioFxPoint[],
  secondary: boolean,
  period = defaultFxPeriod('trans')!
) {
  const phase = phaseClock(clock)
  const beatAt = (at: number) => phase.beatAt(clock.timeAt(origin + length * at))
  const first = beatAt(0),
    last = beatAt(1)
  // Dense patterns fall below a pixel and alias when the whole track is shown.
  if (!(last > first) || (last - first) / period > 256) return ''
  const width = (p: StudioFxPoint) => (secondary ? p.amount : (p.gateWidth ?? 0.5))
  let path = ''
  let start = first
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    const end = beatAt(b.at)
    if (end > start) {
      const x = (beat: number) => 100 * (a.at + ((b.at - a.at) * (beat - start)) / (end - start))
      const value = (beat: number) =>
        width(a) + ((width(b) - width(a)) * (beat - start)) / (end - start)
      for (let j = Math.floor(start / period); j * period < end; j++) {
        const l = Math.max(start, j * period),
          r = Math.min(end, (j + 1) * period)
        const left = value(l) - (l / period - j),
          right = value(r) - (r / period - j)
        if (left <= 0 && right <= 0) continue
        const cross = left === right ? l : l + ((r - l) * left) / (left - right)
        const from = x(left > 0 ? l : cross),
          to = x(right > 0 ? r : cross)
        if (to > from)
          path += 'M' + from.toFixed(4) + ' 0H' + to.toFixed(4) + 'V100H' + from.toFixed(4) + 'Z'
      }
    }
    start = end
  }
  return path
}
