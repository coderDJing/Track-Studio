import { describe, expect, it } from 'vitest'
import {
  STUDIO_FX_QUICK_SHAPES,
  STUDIO_FX_QUICK_SHAPE_META,
  buildQuickFxShapeCurve,
  formatStudioFxAxisValue,
  stepClampedPercent
} from './studioFxQuickShapes'

describe('studioFxQuickShapes', () => {
  it('builds normalized curves spanning [0, 1] for all 5 quick shapes in unipolar and bipolar modes', () => {
    expect(STUDIO_FX_QUICK_SHAPE_META.map((item) => item.id)).toEqual([...STUDIO_FX_QUICK_SHAPES])
    for (const bipolar of [false, true]) {
      for (const shape of STUDIO_FX_QUICK_SHAPES) {
        const curve = buildQuickFxShapeCurve(shape, bipolar)
        expect(curve.length).toBeGreaterThanOrEqual(3)
        expect(curve[0]?.at).toBe(0)
        expect(curve.at(-1)?.at).toBe(1)
        for (let i = 1; i < curve.length; i += 1) {
          expect(curve[i]!.at).toBeGreaterThan(curve[i - 1]!.at)
        }
      }
    }
    expect(buildQuickFxShapeCurve('arch', true)[1]).toEqual({ at: 0.5, amount: -0.8 })
    expect(buildQuickFxShapeCurve('arch', false)[1]).toEqual({ at: 0.5, amount: 1 })
  })

  it('formats primary and secondary studio FX axis readouts accurately', () => {
    const base = {
      value: 0.5,
      secondary: false,
      bipolar: false,
      pitch: false,
      trans: false,
      delayFeedback: 0.6,
      pitchAxisLabel: 'st',
      formatDeckFilter: (v: number) => `FLT ${v}`
    }
    expect(formatStudioFxAxisValue(base)).toBe('50%')
    expect(formatStudioFxAxisValue({ ...base, bipolar: true, value: 0.75 })).toBe('FLT 50')
    expect(formatStudioFxAxisValue({ ...base, secondary: true, bipolar: true, value: 0 })).toMatch(
      /^Q \d+\.\d{2}$/
    )
    expect(formatStudioFxAxisValue({ ...base, secondary: true, pitch: true, value: 0.75 })).toBe(
      '6.00 st'
    )
    expect(formatStudioFxAxisValue({ ...base, secondary: true, trans: true, value: 0.4 })).toBe(
      '40%'
    )
    expect(formatStudioFxAxisValue({ ...base, secondary: true, value: 0.5 })).toBe('30%')
  })

  it('steps and clamps percentage sliders within bounds', () => {
    expect(stepClampedPercent(45, 20, 80, 0)).toBe(65)
    expect(stepClampedPercent(75, 20, 80, 0)).toBe(80)
    expect(stepClampedPercent(10, -20, 100, 0)).toBe(0)
  })
})
