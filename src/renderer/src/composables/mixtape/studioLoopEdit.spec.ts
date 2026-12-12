import { it, expect } from 'vitest'
import { editStudioLoop } from './studioLoopEdit'
import { masterClock } from './timelineBeatNavigation'

const clock = {
  beatAt: (sec: number) => (sec <= 5 ? sec * 2 : 10 + (sec - 5) * 3),
  timeAt: (beat: number) => (beat <= 10 ? beat / 2 : 5 + (beat - 10) / 3)
}
it('keeps the beat count when moving a loop across a tempo change', () => {
  const loop = editStudioLoop({ start: 2, end: 5 }, 10, clock)
  expect(loop.action('next')).toEqual({ start: 5, end: 7 })
  expect(loop.action('double')).toEqual({ start: 2, end: 7 })
  expect(loop.action('half')).toEqual({ start: 2, end: 3.5 })
  expect(loop.action('previous')).toEqual({ start: 0, end: 3 })
  expect(loop.adjust('move', 100, 'free')).toEqual({ start: 8, end: 10 })
})
it('snaps handles, supports fine movement and prevents an inverted region', () => {
  const loop = editStudioLoop({ start: 1, end: 4 }, 10, clock)
  expect(loop.adjust('start', 0.42, 'snap').start).toBe(1.5)
  expect(loop.adjust('start', 0.42, 'free').start).toBeCloseTo(1.42)
  expect(loop.adjust('end', -1, 'step').end).toBe(3.5)
  expect(loop.adjust('end', -100, 'step').end).toBeGreaterThan(1)
  expect(
    editStudioLoop({ start: 1, end: 4 }, 10, null).adjust('move', 0.12, 'snap').start
  ).toBeCloseTo(1.12)
})

it('allows a partial beat before the first grid line', () => {
  const shifted = masterClock(0.25, [
    { sec: 0, bpm: 120 },
    { sec: 10, bpm: 120 }
  ])!
  expect(shifted.timeAt(shifted.beatAt(0.125))).toBeCloseTo(0.125)
  const loop = editStudioLoop({ start: 1, end: 3 }, 10, shifted)
  expect(loop.action('previous')).toEqual({ start: 0, end: 2 })
  expect(loop.adjust('start', -2, 'free').start).toBe(0)
})
