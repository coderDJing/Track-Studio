import { describe, expect, it } from 'vitest'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { normalizeMixEnvelopePoints, sampleMixEnvelopeAtSec } from './gainEnvelope'
import { replaceOverlapFade, type OverlapFade } from './transitionLengthFade'
import type { MixtapeTrack } from './types'

const track = parseSnapshot({ id: 'a', filePath: 'a.wav' }, 0, '')
const clock = { start: 0, duration: 28, base: 28 }
const span = { start: 8, end: 16 }
function render(item: MixtapeTrack, shape: Exclude<OverlapFade, 'keep'>, outgoing: boolean) {
  const edits: AutomationChange[] = []
  expect(replaceOverlapFade(item, clock, span, outgoing, shape, edits)).toBe(true)
  return normalizeMixEnvelopePoints('volume', edits[0].after, clock.base)
}

describe('Studio overlap volume curves', () => {
  it.each([
    ['linear', 0.25],
    ['smooth', 0.15625],
    ['equalPower', Math.sin(Math.PI / 8)]
  ] as const)('writes complementary %s curves to source automation', (shape, quarter) => {
    const incoming = render(track, shape, false)
    const outgoing = render(track, shape, true)
    expect(sampleMixEnvelopeAtSec('volume', incoming, 10)).toBeCloseTo(quarter, 3)
    expect(sampleMixEnvelopeAtSec('volume', outgoing, 14)).toBeCloseTo(quarter, 3)
    expect(sampleMixEnvelopeAtSec('volume', incoming, 15.999)).toBeCloseTo(1, 3)
    expect(sampleMixEnvelopeAtSec('volume', outgoing, 15.999)).toBeLessThan(0.001)
  })

  it('retains adjacent automation and reapplying the same shape is a no-op', () => {
    const volumeEnvelope = [
      { sec: 0, gain: 0.3, bend: 0.2 },
      { sec: 8, gain: 0.7 },
      { sec: 20, gain: 0.8, bend: -0.2 },
      { sec: 28, gain: 0.5 }
    ]
    const item = { ...track, volumeEnvelope }
    const result = render(item, 'equalPower', true)
    expect(result[0]).toEqual(volumeEnvelope[0])
    expect(result.slice(-2)).toEqual(volumeEnvelope.slice(-2))
    expect(sampleMixEnvelopeAtSec('volume', result, 12)).toBeCloseTo(0.7 * Math.SQRT1_2, 5)
    const edits: AutomationChange[] = []
    expect(
      replaceOverlapFade(
        { ...track, volumeEnvelope: result },
        clock,
        span,
        true,
        'equalPower',
        edits
      )
    ).toBe(true)
    expect(edits).toEqual([])
  })

  it('continues the fade across a splice using each audible section’s source time', () => {
    const cut = { startSec: 12, endSec: 16, pass: 0 }
    const edits: AutomationChange[] = []
    expect(
      replaceOverlapFade(
        track,
        { ...clock, duration: 24, cuts: [cut] },
        span,
        true,
        'linear',
        edits
      )
    ).toBe(true)
    const result = normalizeMixEnvelopePoints('volume', edits[0].after, clock.base)
    expect(sampleMixEnvelopeAtSec('volume', result, 11.999)).toBeCloseTo(0.5, 3)
    expect(sampleMixEnvelopeAtSec('volume', result, 16.001)).toBeCloseTo(0.5, 3)
    expect(sampleMixEnvelopeAtSec('volume', result, 19.999)).toBeLessThan(0.001)
  })

  it('refuses a source fade that would also change a different audible loop pass', () => {
    const edits: AutomationChange[] = []
    const item = { ...track, loopSegments: [{ startSec: 8, endSec: 12, repeatCount: 1 }] }
    expect(replaceOverlapFade(item, { ...clock, duration: 32 }, span, true, 'linear', edits)).toBe(
      false
    )
    expect(edits).toEqual([])
  })
})
