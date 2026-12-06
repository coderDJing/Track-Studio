import { expect, it } from 'vitest'
import { assessMashupBars, mashupFitDetails } from './mashupFitDetails'
it('distinguishes a loud competing part, correlated residual and silence', () => {
  const signal = (freq: number, gain: number) => ({
    rate: 8000,
    samples: Float32Array.from(
      { length: 64000 },
      (_, i) => gain * Math.sin((i * 2 * Math.PI * freq) / 8000)
    )
  })
  const vocal = signal(220, 0.2),
    backing = signal(440, 0.8),
    different = signal(1100, 0.5)
  const starts = [0, 1, 2, 3, 4, 5, 6, 7],
    scores = [0.2, 0.2, 0.2, 0.2, 0.9, 0.9, 0.9, null]
  const details = mashupFitDetails(vocal, backing, different, 8, starts, scores)
  expect(details.slice(0, 4).every((d) => d.masked && d.weakest && !d.bleed)).toBe(true)
  expect(details[7]).toMatchObject({ masked: false, bleed: false, weakest: false })
  expect(mashupFitDetails(vocal, backing, backing, 8, starts, scores)[0].bleed).toBe(true)
})

it('ranks a sustained clash below equally many scattered clashes and charges masking and residual vocals', () => {
  const sustained = [0.2, 0.2, 0.2, 0.2, 1, 1, 1, 1]
  const scattered = [1, 0.2, 1, 0.2, 1, 0.2, 1, 0.2]
  expect(assessMashupBars(sustained, []).rule).toBeLessThan(assessMashupBars(scattered, []).rule)
  const clean = Array(8).fill(0.8)
  const masked = clean.map(() => ({
    masked: true,
    bleed: true,
    weakest: false,
    maskingRatio: 1,
    bleedRatio: 1
  }))
  expect(assessMashupBars(clean, masked).rule).toBeCloseTo(0.58)
  expect(assessMashupBars([null, null], [])).toEqual({ rule: 0, weakest: -1 })
})
