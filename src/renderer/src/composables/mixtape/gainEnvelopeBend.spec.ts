import { describe, expect, it } from 'vitest'
import {
  interpolateMixtapeEnvelopeGain,
  mixtapeEnvelopeBendThrough,
  mixtapeEnvelopeTimeRatio
} from '@shared/mixtapeEnvelopeBend'
import { validAutomation } from '@shared/mixtapeTransitionMove'
import {
  buildMixEnvelopePolylineByControlPoints,
  mapMixEnvelopeGainToYPercent,
  sampleMixEnvelopeAtSec
} from './gainEnvelope'
import {
  applyEnvelopeSegmentShape,
  replaceEnvelopeRange,
  sliceEnvelope,
  splitEnvelopeAt
} from './gainEnvelopeEditing'

const bent = [
  { sec: 0, gain: 0.1, bend: 0.8 },
  { sec: 10, gain: 1 }
]

describe('ClubCraft envelope bends', () => {
  it('solves the midpoint and the gain threshold for both directions', () => {
    for (const [gain, next, target] of [
      [0.1, 1, 0.8],
      [1, 0.1, 0.8]
    ]) {
      const bend = mixtapeEnvelopeBendThrough(gain, next, target)
      const start = { sec: 0, gain, bend }
      const end = { sec: 4, gain: next }
      expect(bend).toBeGreaterThan(0)
      expect(interpolateMixtapeEnvelopeGain(start, end, 0.5)).toBeCloseTo(target, 10)
      expect(mixtapeEnvelopeTimeRatio(start, end, target)).toBeCloseTo(0.5, 10)
    }
  })

  it('uses the same gain interpolation for the SVG and scheduled audio', () => {
    const polyline = buildMixEnvelopePolylineByControlPoints({
      param: 'volume',
      points: bent,
      durationSec: 10
    })
    const midpoint = polyline.split(' ').find((entry) => entry.startsWith('50.000,'))
    const gain = sampleMixEnvelopeAtSec('volume', bent, 5)
    expect(gain).toBeGreaterThan(0.8)
    expect(Number(midpoint?.split(',')[1])).toBeCloseTo(
      mapMixEnvelopeGainToYPercent('volume', gain),
      2
    )
  })

  it('preserves the shape when splitting a segment or editing a window beside it', () => {
    const split = splitEnvelopeAt(bent, 2)
    const window = sliceEnvelope('volume', bent, 2, 8)
    const replaced = replaceEnvelopeRange(
      'volume',
      bent,
      2,
      8,
      [
        { sec: 2, gain: 0.2 },
        { sec: 8, gain: 0.2 }
      ],
      10
    )
    for (const sec of [0.5, 1.5, 3, 6, 8.5, 9.5]) {
      const expected = sampleMixEnvelopeAtSec('volume', bent, sec)
      expect(sampleMixEnvelopeAtSec('volume', split, sec)).toBeCloseTo(expected, 6)
      expect(
        sampleMixEnvelopeAtSec('volume', sec > 2 && sec < 8 ? window : replaced, sec)
      ).toBeCloseTo(expected, 6)
    }
    expect(validAutomation('volumeEnvelope', split)).toBe(true)
    expect(validAutomation('volumeEnvelope', [{ ...split[0], bend: 1.5 }, ...split.slice(1)])).toBe(
      false
    )
  })

  it('applies linear, easeIn, easeOut, sCurve, and sharp presets in both directions', () => {
    const rising = [
      { sec: 0, gain: 0.05 },
      { sec: 10, gain: 1 }
    ]
    const falling = [
      { sec: 0, gain: 1 },
      { sec: 10, gain: 0.05 }
    ]

    const risingEaseIn = applyEnvelopeSegmentShape(rising, 0, 'easeIn')
    const risingEaseOut = applyEnvelopeSegmentShape(rising, 0, 'easeOut')
    const risingSharp = applyEnvelopeSegmentShape(rising, 0, 'sharp')
    const risingSCurve = applyEnvelopeSegmentShape(rising, 0, 'sCurve')
    const risingLinear = applyEnvelopeSegmentShape(risingEaseIn, 0, 'linear')

    expect(sampleMixEnvelopeAtSec('volume', risingLinear, 5)).toBeCloseTo(0.525, 4)
    expect(sampleMixEnvelopeAtSec('volume', risingEaseIn, 5)).toBeLessThan(0.35)
    expect(sampleMixEnvelopeAtSec('volume', risingEaseOut, 5)).toBeGreaterThan(0.68)
    expect(sampleMixEnvelopeAtSec('volume', risingSharp, 5)).toBeLessThan(0.18)
    expect(risingSCurve).toHaveLength(3)
    expect(sampleMixEnvelopeAtSec('volume', risingSCurve, 2.5)).toBeLessThan(0.24)
    expect(sampleMixEnvelopeAtSec('volume', risingSCurve, 5)).toBeCloseTo(0.525, 4)
    expect(sampleMixEnvelopeAtSec('volume', risingSCurve, 7.5)).toBeGreaterThan(0.8)

    const fallingEaseIn = applyEnvelopeSegmentShape(falling, 0, 'easeIn')
    const fallingEaseOut = applyEnvelopeSegmentShape(falling, 0, 'easeOut')
    expect(sampleMixEnvelopeAtSec('volume', fallingEaseIn, 5)).toBeGreaterThan(0.68)
    expect(sampleMixEnvelopeAtSec('volume', fallingEaseOut, 5)).toBeLessThan(0.35)
    expect(validAutomation('volumeEnvelope', risingSCurve)).toBe(true)
  })
})
