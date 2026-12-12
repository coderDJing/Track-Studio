import type { TransitionRange } from './transitionPresets'
import type { masterClock } from './timelineBeatNavigation'

export type LoopPart = 'start' | 'move' | 'end'
export type LoopAction = 'previous' | 'half' | 'double' | 'next'
export function editStudioLoop(
  range: TransitionRange,
  duration: number,
  clock: ReturnType<typeof masterClock>
) {
  const beat = (time: number) => (clock ? clock.beatAt(time) : time * 2)
  const time = (value: number) => (clock ? clock.timeAt(value) : value / 2)
  const start = beat(range.start),
    end = beat(range.end),
    length = end - start
  const minimum = beat(0)
  const limit = beat(duration)
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
  const bounded = (first: number, last: number) => ({
    start: clamp(time(first), 0, duration),
    end: clamp(time(last), 0, duration)
  })
  function move(first: number) {
    const from = clamp(first, minimum, Math.max(minimum, limit - length))
    return bounded(from, from + length)
  }
  function action(key: LoopAction) {
    if (key === 'previous' || key === 'next')
      return move(start + (key === 'next' ? length : -length))
    return bounded(start, Math.min(limit, start + (key === 'half' ? length / 2 : length * 2)))
  }
  function adjust(part: LoopPart, delta: number, mode: 'snap' | 'free' | 'step') {
    const edge = part === 'end' ? end : start
    const target =
      mode === 'step' ? edge + delta : beat((part === 'end' ? range.end : range.start) + delta)
    const at = mode === 'snap' && clock ? Math.round(target) : target
    if (part === 'move') return move(at)
    const min = Math.min(0.125, length)
    return part === 'start'
      ? bounded(clamp(at, minimum, end - min), end)
      : bounded(start, clamp(at, start + min, limit))
  }
  return { action, adjust }
}
