import { describe, expect, it } from 'vitest'
import { normalizeMixEnvelopePoints, sampleMixEnvelopeAtSec } from './gainEnvelope'
import { presetEnvelope, type HandoffLane } from './transitionPresets'

const pair = {
  start: 4,
  end: 12,
  pivot: 8,
  fadeStart: 7.5,
  fadeEnd: 8.5,
  outgoing: 'a',
  incoming: 'b'
}
const points = normalizeMixEnvelopePoints(
  'volume',
  [
    { sec: 0, gain: 0.5 },
    { sec: 3, gain: 1 },
    { sec: 4, gain: 0.8 },
    { sec: 6, gain: 0.5 },
    { sec: 12, gain: 1 },
    { sec: 15, gain: 0.4 }
  ],
  16
)
describe('transition presets', () => {
  it.each(['crossfade', 'cut', 'low'] as const)(
    '%s preserves the existing automation on both sides of the interval',
    (preset) => {
      for (const outgoing of [true, false]) {
        const result = presetEnvelope(preset, pair, outgoing, 0, 16, points)
        for (const sec of [0, 3.8, 3.999, 12.001, 13, 16]) {
          expect(sampleMixEnvelopeAtSec('volume', result, sec)).toBeCloseTo(
            sampleMixEnvelopeAtSec('volume', points, sec),
            5
          )
        }
        expect(presetEnvelope(preset, pair, outgoing, 0, 16, result)).toEqual(result)
      }
    }
  )
  it('keeps the crossfade at equal power and places both hard cuts on the same project beat', () => {
    const flat = normalizeMixEnvelopePoints('volume', [], 16)
    const out = presetEnvelope('crossfade', pair, true, 0, 16, flat)
    const into = presetEnvelope('crossfade', pair, false, 4, 16, flat)
    for (let time = 4; time <= 12; time++) {
      expect(
        sampleMixEnvelopeAtSec('volume', out, time) ** 2 +
          sampleMixEnvelopeAtSec('volume', into, time - 4) ** 2
      ).toBeCloseTo(1, 3)
    }
    const cut = presetEnvelope('cut', pair, false, 4, 16, flat)
    expect(cut.filter((p) => p.sec === 4).map((p) => p.gain)).toEqual([0.0001, 1])
  })

  it.each([
    ['crossfade', undefined],
    ['low', undefined],
    ['mid', undefined],
    ['high', undefined],
    ['crossfade', 'vocal'],
    ['crossfade', 'inst'],
    ['crossfade', 'bass'],
    ['crossfade', 'drums']
  ] satisfies Array<['crossfade' | 'low' | 'mid' | 'high', HandoffLane | undefined]>)(
    '%s (%s) keeps a partial handoff quiet up to the clip boundaries, including when reapplied',
    (preset, lane) => {
      const param = lane ?? (preset === 'crossfade' ? 'volume' : preset)
      const target = { ...pair, overlap: { start: 2, end: 20 } }
      const flat = normalizeMixEnvelopePoints(param, undefined, 20)
      const oldOut = presetEnvelope(preset, pair, true, 0, 20, flat, lane)
      const oldIn = presetEnvelope(preset, pair, false, 2, 20, flat, lane)
      const out = presetEnvelope(preset, target, true, 0, 20, oldOut, lane)
      const incoming = presetEnvelope(preset, target, false, 2, 20, oldIn, lane)

      expect(sampleMixEnvelopeAtSec(param, out, 3)).toBe(1)
      expect(sampleMixEnvelopeAtSec(param, out, 8)).toBeGreaterThan(0.3)
      expect(sampleMixEnvelopeAtSec(param, out, 8)).toBeLessThan(0.9)
      for (const sec of [12, 12.0001, 16, 20])
        expect(sampleMixEnvelopeAtSec(param, out, sec)).toBe(0.0001)
      for (const sec of [0, 1, 1.9999, 2])
        expect(sampleMixEnvelopeAtSec(param, incoming, sec)).toBe(0.0001)
      expect(sampleMixEnvelopeAtSec(param, incoming, 16)).toBe(1)
      expect(presetEnvelope(preset, target, true, 0, 20, out, lane)).toEqual(out)
      expect(presetEnvelope(preset, target, false, 2, 20, incoming, lane)).toEqual(incoming)
    }
  )

  it('rejoins an interior edit smoothly while preserving the envelope outside', () => {
    const target = { ...pair, overlap: { start: 4, end: 12 } }
    const flat = normalizeMixEnvelopePoints('volume', undefined, 16)
    const out = presetEnvelope('crossfade', target, true, 0, 16, flat)
    const incoming = presetEnvelope('crossfade', target, false, 0, 16, flat)
    expect(out.filter((point) => point.sec === 12)).toEqual([{ sec: 12, gain: 1 }])
    expect(incoming.filter((point) => point.sec === 4)).toEqual([{ sec: 4, gain: 1 }])
    expect(sampleMixEnvelopeAtSec('volume', out, 11.975)).toBeCloseTo(0.5)
    expect(sampleMixEnvelopeAtSec('volume', incoming, 4.025)).toBeCloseTo(0.5)
    expect(sampleMixEnvelopeAtSec('volume', out, 12.001)).toBe(1)
    expect(sampleMixEnvelopeAtSec('volume', incoming, 3.999)).toBe(1)
  })
})
