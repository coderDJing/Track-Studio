import { describe, it, expect, vi } from 'vitest'
import { readSampleVolume, sampleVolumeAt, visibleSampleVolume } from '@shared/mixtapeSampleVolume'
import { readFilterOuts } from '@shared/mixtapeFilterOut'
import { filterBarAt } from './transitionPresets'
import { connectTimelineOutput, scheduleFilterOut } from './timelineOutputEffects'
import type { TransportEntry } from './timelineTransportAudioData'

const curve = [
  { sec: 2, db: 0 },
  { sec: 3, db: -6 },
  { sec: 4, db: -6 },
  { sec: 5, db: 0 }
]
const param = () => ({
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn()
})
describe('sample volume automation', () => {
  it('keeps source coordinates and interpolates at both trim edges without discarding hidden points', () => {
    expect(visibleSampleVolume(curve, 2.5, 4.5)).toEqual([
      { sec: 2.5, db: -3 },
      ...curve.slice(1, 3),
      { sec: 4.5, db: -3 }
    ])
    expect(sampleVolumeAt([], 1)).toBe(0)
    expect(readSampleVolume([curve[3], ...curve, { sec: 3, db: -8 }, { sec: NaN, db: 1 }])).toEqual(
      [curve[0], { sec: 3, db: -8 }, ...curve.slice(2)]
    )
  })
  it('seeks into a trimmed clip at the interpolated dB and ends automation at the trim edge', () => {
    const gain = param(),
      curveNode = { gain, connect: vi.fn(), disconnect: vi.fn() }
    const source = {
      context: { createGain: () => curveNode },
      connect: vi.fn()
    } as unknown as GainNode
    const entry = { sampleVolume: curve, localStartSec: 2, duration: 2.5 } as TransportEntry
    const fx = connectTimelineOutput(entry, source, {} as AudioNode)!
    fx.schedule(10, 0.5)
    expect(gain.setValueAtTime).toHaveBeenCalledWith(10 ** (-3 / 20), 10)
    expect(gain.exponentialRampToValueAtTime.mock.calls).toEqual([
      [10 ** (-6 / 20), 10.5],
      [10 ** (-6 / 20), 11.5],
      [10 ** (-3 / 20), 12]
    ])
    fx.disconnect()
    expect(curveNode.disconnect).toHaveBeenCalled()
  })
})
describe('four-beat filter exit', () => {
  const ranges = [{ startSec: 4, cutSec: 6, endSec: 12 }]
  it('picks the complete bar at the click, including the first beat of the next bar', () => {
    const at = (time: number, end = 10) =>
      filterBarAt([0, 2, 4, 6, 8, 10], { start: 3, end }, time, (s) => s + 2)
    expect(at(5)).toEqual({ start: 4, end: 6 })
    expect(at(6)).toEqual({ start: 6, end: 8 })
    expect(at(3, 4.5)).toBeUndefined()
    expect(readFilterOuts([...ranges, { startSec: 7, cutSec: 8, endSec: 11 }])).toEqual(ranges)
  })
  it.each([3, 5, 7])('schedules only events at or after the playback offset %s', (local) => {
    const frequency = param(),
      gain = param()
    scheduleFilterOut(
      ranges,
      { frequency, context: { sampleRate: 48000 } } as unknown as BiquadFilterNode,
      { gain } as unknown as GainNode,
      10,
      local,
      12
    )
    for (const p of [frequency, gain])
      for (const method of Object.values(p))
        expect(method.mock.calls.every(([, when]) => when >= 10)).toBe(true)
    if (local === 5)
      expect(
        frequency.setValueAtTime.mock.calls.some(([hz, t]) => t === 10 && hz > 150 && hz < 350)
      ).toBe(true)
    if (local === 7) expect(gain.setValueAtTime).toHaveBeenCalledWith(0, 10)
    expect(gain.linearRampToValueAtTime.mock.calls.every(([level]) => level === 0)).toBe(true)
  })
})

describe('sample EQ automation', () => {
  it('schedules each band independently in dB on a seek, and releases its filters', () => {
    const createBiquadFilter = () => ({
      type: '',
      frequency: { value: 0 },
      Q: { value: 0 },
      gain: param(),
      connect: vi.fn(),
      disconnect: vi.fn()
    })
    const factory = vi.fn(createBiquadFilter)
    const source = {
      connect: vi.fn(),
      context: { createBiquadFilter: factory }
    } as unknown as GainNode
    const entry = {
      localStartSec: 2,
      duration: 2,
      sampleEq: { low: curve, high: [{ sec: 0, db: 3 }] }
    } as TransportEntry
    const fx = connectTimelineOutput(entry, source, {} as AudioNode)!
    fx.schedule(8, 0.5)
    const [low, high] = factory.mock.results.map((r) => r.value)
    expect([low.type, high.type]).toEqual(['lowshelf', 'highshelf'])
    expect(low.gain.setValueAtTime).toHaveBeenCalledWith(-3, 8)
    expect(low.gain.linearRampToValueAtTime.mock.calls).toEqual([
      [-6, 8.5],
      [-6, 9.5]
    ])
    expect(high.gain.setValueAtTime).toHaveBeenCalledWith(3, 8)
    fx.disconnect()
    expect(low.disconnect).toHaveBeenCalledOnce()
    expect(high.disconnect).toHaveBeenCalledOnce()
  })
})
