import { adjustDeckCurve } from './studioDeckCurve'
import { describe, expect, it } from 'vitest'
import { createRecordedLane, recordedKnobGain, recordedKnobValue } from './studioAutomationTake'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
describe('Studio knob recording', () => {
  it('uses the entire knob for volume and puts unity at the center of the EQ knob', () => {
    for (const pos of [0.25, 0.5, 0.75, 1]) {
      expect(recordedKnobGain('volume', pos)).toBe(pos)
      expect(recordedKnobValue('volume', pos)).toBe(pos)
    }
    expect(recordedKnobGain('volume', 0)).toBeCloseTo(0.0001, 6)
    expect(recordedKnobGain('low', 0.5)).toBe(1)
    expect(recordedKnobValue('mid', 1)).toBe(0.5)
  })
  it('changes the whole song on an unshaped lane without generating a redundant unity curve', () => {
    const edited = adjustDeckCurve('mid', [], 90, 14, 0.6)
    expect(edited).toEqual([
      { sec: 0, gain: 0.6 },
      { sec: 90, gain: 0.6 }
    ])
    expect(adjustDeckCurve('mid', edited, 90, 55, 1)).toEqual([])
  })
  it('places a knob point on an existing curve and preserves the other side of a cut', () => {
    const original = [
      { sec: 0, gain: 1 },
      { sec: 20, gain: 0.2 },
      { sec: 20, gain: 1 },
      { sec: 60, gain: 0.1 }
    ]
    const edited = adjustDeckCurve('volume', original, 60, 20, 0.7)
    expect(edited.length).toBe(4)
    expect(sampleMixEnvelopeAtSec('volume', edited, 20)).toBeCloseTo(0.7)
    expect(edited[2]).toEqual(original[2])
    expect(original[1].gain).toBe(0.2)
    const inserted = adjustDeckCurve('volume', edited, 60, 30, 0.6)
    expect(inserted[3]).toEqual({ sec: 30, gain: 0.6 })
    expect(inserted[4]).toEqual(original[3])
  })
  it('punches only the touched interval and retains the original curve either side', () => {
    const base = [
      { sec: 0, gain: 1, bend: 0.5 },
      { sec: 8, gain: 0.2 }
    ]
    const take = createRecordedLane('volume', base, 8)
    take.set(2, 0.3, 'full')
    take.set(3, 0.8, 'full')
    take.advance(4, 'full')
    for (const sec of [0, 0.7, 1.5, 4.7, 7, 8])
      expect(sampleMixEnvelopeAtSec('volume', take.curve(), sec)).toBeCloseTo(
        sampleMixEnvelopeAtSec('volume', base, sec),
        4
      )
    expect(sampleMixEnvelopeAtSec('volume', take.curve(), 3.5)).toBeCloseTo(0.8)
    expect(take.curve(8)).not.toEqual(take.curve())
  })
  it('retains a reversal during a continuous drag and a held gain between gestures', () => {
    const take = createRecordedLane('volume', [], 12)
    for (let i = 0; i <= 120; i++) {
      const t = i / 120
      take.set(1 + t, 0.25 + 0.7 * Math.sin(Math.PI * t), 'full')
    }
    take.advance(6, 'full')
    take.set(6.1, 0.75, 'full')
    take.advance(7, 'full')
    const points = take.curve()
    expect(points.length).toBeLessThan(45)
    expect(sampleMixEnvelopeAtSec('volume', points, 1.5)).toBeCloseTo(0.95, 2)
    expect(sampleMixEnvelopeAtSec('volume', points, 5)).toBeCloseTo(0.25, 4)
    expect(sampleMixEnvelopeAtSec('volume', points, 6.5)).toBeCloseTo(0.75, 4)
  })
  it('overdubs a later pass without drawing across a loop wrap or a cut', () => {
    const take = createRecordedLane('low', [], 16)
    take.set(7, 0.25, 'A')
    take.advance(8, 'A')
    take.advance(2, 'A')
    expect(take.held).toBe(false)
    take.set(2, 1.7, 'A')
    take.advance(3, 'A')
    take.advance(12, 'B')
    const at = (sec: number) => sampleMixEnvelopeAtSec('low', take.curve(), sec)
    expect([at(2.5), at(5), at(7.5), at(12)]).toEqual([1.7, 1, 0.25, 1])
  })
})
