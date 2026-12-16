import { describe, expect, it } from 'vitest'
import {
  computeInlineGridPopoverStyle,
  filterVisibleInlineBeatTicks,
  formatInlineGridDragBadge,
  stepInlineBpmValue
} from './inlineBeatGridOverlayState'

describe('inlineBeatGridOverlayState', () => {
  it('filters visible ticks by viewport window and preserves downbeats when beats are dense', () => {
    const ticks = filterVisibleInlineBeatTicks({
      lines: [
        { sec: 0, sourceSec: 0, level: 'downbeat' },
        { sec: 0.5, sourceSec: 0.5, level: 'beat' },
        { sec: 1.0, sourceSec: 1.0, level: 'downbeat' },
        { sec: 30, sourceSec: 30, level: 'downbeat' }
      ],
      durationSec: 40,
      itemWidth: 400, // 10 px/sec -> 0.5s is 5px (< 14px minSpacingPx)
      itemStartX: 0,
      scrollLeft: 0,
      viewportWidth: 120
    })
    expect(ticks.map((item) => item.sourceSec)).toEqual([0, 1])
    expect(ticks[1]?.level).toBe('downbeat')
  })

  it('positions inline grid popover inside viewport bounds above or below click target', () => {
    const above = computeInlineGridPopoverStyle({
      clientX: 40,
      clientY: 500,
      viewportWidth: 1000,
      viewportHeight: 720
    })
    expect(above.left).toBe('8px')
    expect(above.top).toBe('216px')

    const below = computeInlineGridPopoverStyle({
      clientX: 980,
      clientY: 120,
      viewportWidth: 1000,
      viewportHeight: 720
    })
    expect(below.left).toBe('716px')
    expect(below.top).toBe('134px')
  })

  it('formats drag delta badges and clamps stepped BPM strings cleanly', () => {
    const labels = { whole: 'Whole', fromHere: 'From here', single: 'Single' }
    expect(
      formatInlineGridDragBadge({
        mode: 'single',
        deltaSourceSec: 0.015,
        percentText: '+3%',
        labels
      })
    ).toBe('Single +15 ms (+3%)')
    expect(
      formatInlineGridDragBadge({
        mode: 'whole',
        deltaSourceSec: -0.008,
        percentText: '',
        labels
      })
    ).toBe('Whole -8 ms')
    expect(stepInlineBpmValue('128.00', 120, 5)).toBe('133.00')
    expect(stepInlineBpmValue('', 125, -200)).toBe('20.00')
    expect(stepInlineBpmValue('298', 120, 10)).toBe('300.00')
  })
})
