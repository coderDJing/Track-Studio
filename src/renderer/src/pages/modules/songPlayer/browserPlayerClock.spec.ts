import { afterEach, expect, it, vi } from 'vitest'
import { startBrowserPlayerClock } from './browserPlayerClock'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('keeps time when Chromium suspends frames and releases both schedules on pause', () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  let draw = () => {}
  const requestFrame = vi.fn((callback: () => void) => {
    draw = callback
    return 123
  })
  const cancelFrame = vi.fn()
  vi.stubGlobal('requestAnimationFrame', requestFrame)
  vi.stubGlobal('cancelAnimationFrame', cancelFrame)
  const tick = vi.fn()
  const stop = startBrowserPlayerClock(tick)

  vi.advanceTimersByTime(30)
  draw()
  vi.advanceTimersByTime(10)
  expect(tick).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(80)
  expect(tick).toHaveBeenCalledTimes(3)
  stop()
  expect(cancelFrame).toHaveBeenCalledWith(123)
  vi.advanceTimersByTime(200)
  expect(tick).toHaveBeenCalledTimes(3)
})
