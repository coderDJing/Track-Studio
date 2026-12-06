import { describe, expect, it } from 'vitest'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
import { resetTransitionEnvelope } from './transitionFadeReset'
import { presetEnvelope, type TransitionPair } from './transitionPresets'

describe('resetting a transition fade', () => {
  it('restores the complete overlap, including quiet holds beyond the audition phrase', () => {
    const overlap = { start: 20, end: 65.12343 }
    const pair: TransitionPair = {
      outgoing: 'first',
      incoming: 'second',
      start: 25,
      end: 40,
      overlap,
      pivot: 32,
      fadeStart: 30,
      fadeEnd: 34
    }
    const duration = 65.12343
    const original = [
      { sec: 0, gain: 1 },
      { sec: duration, gain: 1 }
    ]
    for (const [isOutgoing, origin, quietAt] of [
      [true, 0, 60],
      [false, 20, 1]
    ] as const) {
      const faded = presetEnvelope('crossfade', pair, isOutgoing, origin, duration, original)
      expect(sampleMixEnvelopeAtSec('volume', faded, quietAt)).toBe(0.0001)
      const reset = resetTransitionEnvelope('volume', overlap, origin, duration, faded)
      expect(reset.every(({ gain }) => gain === 1)).toBe(true)
      expect(reset.at(-1)).toEqual({ sec: duration, gain: 1 })
    }
  })

  it('keeps adjacent automation and smooths over a previously non-neutral boundary', () => {
    const points = [
      { sec: 0, gain: 0.75 },
      { sec: 4, gain: 0.5 },
      { sec: 4, gain: 0.0001 },
      { sec: 12, gain: 0.0001 },
      { sec: 12, gain: 0.6 },
      { sec: 16, gain: 0.8 }
    ]
    const overlap = { start: 106, end: 114 }
    const reset = resetTransitionEnvelope('bass', overlap, 102, 16, points)
    expect(reset).toEqual([
      { sec: 0, gain: 0.75 },
      { sec: 4, gain: 0.5 },
      { sec: 4.05, gain: 1 },
      { sec: 11.95, gain: 1 },
      { sec: 12, gain: 0.6 },
      { sec: 16, gain: 0.8 }
    ])
    expect(resetTransitionEnvelope('bass', overlap, 102, 16, reset)).toEqual(reset)
  })

  it('leaves a neutral band alone when another transition starts on the same boundary', () => {
    const points = [
      { sec: 0, gain: 1 },
      { sec: 12, gain: 1 },
      { sec: 12, gain: 0.0001 },
      { sec: 16, gain: 0.0001 }
    ]
    expect(resetTransitionEnvelope('low', { start: 4, end: 12 }, 0, 16, points)).toBe(points)
  })
})
