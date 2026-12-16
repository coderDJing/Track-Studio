import { describe, expect, it } from 'vitest'
import { dbToLinearGain, linearGainToDb } from './gainEnvelope'
import {
  findNearestWindowPointIndex,
  hasNonUnityWindowPoints,
  nudgeEnvelopeGainByDb,
  resetWindowPointsToUnity
} from './transitionCurveRowEdit'

describe('transitionCurveRowEdit', () => {
  it('nudges gain in dB, snaps near 0 dB to unity, and respects volume 0 dB ceiling', () => {
    const downHalf = nudgeEnvelopeGainByDb('low', 1, -0.5)
    expect(linearGainToDb(downHalf)).toBeCloseTo(-0.5, 2)

    const backToUnity = nudgeEnvelopeGainByDb('low', downHalf, 0.5)
    expect(backToUnity).toBe(1)

    // Volume envelope ceiling is 0 dB (gain = 1)
    expect(nudgeEnvelopeGainByDb('volume', 1, 1)).toBe(1)

    // EQ / Gain ceiling is +12 dB
    const boosted = nudgeEnvelopeGainByDb('high', dbToLinearGain(11.8), 1)
    expect(linearGainToDb(boosted)).toBeCloseTo(12, 2)
  })

  it('lifts muted floor points cleanly into audible dB range and drops to mute floor below min dB', () => {
    const lifted = nudgeEnvelopeGainByDb('volume', 0.0001, 0.5)
    expect(linearGainToDb(lifted)).toBeCloseTo(-25.5, 2)

    const muted = nudgeEnvelopeGainByDb('volume', dbToLinearGain(-26), -0.5)
    expect(muted).toBeCloseTo(0.0001, 6)
  })

  it('locates nearest control point within hit distance in window pixel space', () => {
    const points = [
      { sec: 10, gain: 1 },
      { sec: 14, gain: dbToLinearGain(-6) },
      { sec: 18, gain: 0.0001 }
    ]
    const hitMiddle = findNearestWindowPointIndex({
      points,
      spanStart: 10,
      spanEnd: 18,
      lane: 'low',
      widthPx: 200,
      heightPx: 40,
      offsetX: 102,
      offsetY: 24
    })
    expect(hitMiddle).toBe(1)

    const missFar = findNearestWindowPointIndex({
      points,
      spanStart: 10,
      spanEnd: 18,
      lane: 'low',
      widthPx: 200,
      heightPx: 40,
      offsetX: 55,
      offsetY: 2,
      maxDistancePx: 12
    })
    expect(missFar).toBe(-1)
  })

  it('detects non-unity window curves and resets windows to flat unity endpoints', () => {
    expect(
      hasNonUnityWindowPoints([
        { sec: 4, gain: 1 },
        { sec: 12, gain: 1 }
      ])
    ).toBe(false)
    expect(
      hasNonUnityWindowPoints([
        { sec: 4, gain: 1, bend: 0.35 },
        { sec: 12, gain: 1 }
      ])
    ).toBe(true)
    expect(
      hasNonUnityWindowPoints([
        { sec: 4, gain: 1 },
        { sec: 8, gain: 0.5 },
        { sec: 12, gain: 1 }
      ])
    ).toBe(true)

    expect(
      resetWindowPointsToUnity([
        { sec: 4, gain: 0.25, bend: -0.4 },
        { sec: 8, gain: 0.6 },
        { sec: 12, gain: 0.0001 }
      ])
    ).toEqual([
      { sec: 4, gain: 1 },
      { sec: 12, gain: 1 }
    ])
  })
})
