import { keyRamp, keyTargets, pairKeys, type KeyChange } from '@shared/mixtapeKeyChange'
import type { StudioFxWindow } from './studioTransitionFxPlan'
import type { MixtapeTrack } from './types'
import type { transitionMusicalClock } from './timelineBeatNavigation'

type Clock = Pick<ReturnType<typeof transitionMusicalClock>, 'beatAt' | 'timeAt'>
export function studioKeyWindows(
  clock: Clock,
  start: number,
  end: number,
  outgoing: MixtapeTrack,
  incoming: MixtapeTrack,
  change: KeyChange
) {
  const windows = new Map<string, StudioFxWindow>()
  const targets = keyTargets(pairKeys(outgoing, incoming), change)
  const origin = clock.beatAt(start)
  const beats = clock.beatAt(end) - origin
  if (!targets || !(beats > 0) || !(end > start)) return windows
  const ramp = keyRamp(change, beats)
  const at = (f: number) =>
    f <= 0 ? start : f >= 1 ? end : Math.min(end, Math.max(start, clock.timeAt(origin + f * beats)))
  // The insert slews pitch ratios. Keep the knots distinct for an instant swap.
  const right = at(ramp.end)
  const left = Math.max(start, Math.min(right - 0.0001, at(ramp.start)))
  function add(id: string, from: number, to: number) {
    if (from === to || (ramp.start === 1 && from === 0) || (right === start && to === 0)) return
    const points = [{ sec: start, pitch: right === start ? to : from, amount: 1 }]
    if (ramp.start === 1) {
      points.push({ sec: end, pitch: from, amount: 1 })
    } else {
      if (left > start) points.push({ sec: left, pitch: from, amount: 1 })
      if (right > start && right < end) points.push({ sec: right, pitch: to, amount: 1 })
      points.push({ sec: end, pitch: to, amount: 1 })
    }
    windows.set(id, {
      start,
      end,
      bounded: true,
      beats: [],
      lanes: { pitch: points },
      blockId: 'key-change:' + JSON.stringify([outgoing.id, incoming.id])
    })
  }
  add(outgoing.id, 0, targets.out)
  add(incoming.id, targets.into, 0)
  return windows
}
