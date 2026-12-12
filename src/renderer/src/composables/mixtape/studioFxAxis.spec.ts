// pnpm exec vitest run studioFxAxis
import { it, expect } from 'vitest'
import { STUDIO_FILTER_MAX_Q } from '@shared/mixtapeStudioTransitionFx'
import { commitSecondary, secondaryPoints } from './studioFxAxis'
import { moveFxPoint } from './useStudioFxSelection'
const source = [
  { at: 0, amount: 0.163254, bend: 0.23 },
  { at: 0.3, amount: 0.65 },
  { at: 1, amount: 0 }
]
it.each(['filter', 'pitch', 'pingPong'] as const)(
  'keeps the %s amount, bend and exact values when switching axes',
  (effect) => {
    const p = secondaryPoints(effect, source)
    expect(commitSecondary(effect, p, source)).toEqual(source)
    const next = moveFxPoint(p, 1, 0.45, 1)
    const saved = commitSecondary(effect, next.curve, source)
    expect(saved[0]).toEqual(source[0])
    expect(saved[1].amount).toBe(0.65)
    expect(saved[1].at).toBe(0.45)
    expect(saved[1]).not.toHaveProperty('level')
    if (effect === 'filter') expect(saved[1].q).toBeCloseTo(STUDIO_FILTER_MAX_Q)
    if (effect === 'pitch') expect(saved[1].pitch).toBe(12)
  }
)
it('preserves the delay send while changing the feedback envelope', () => {
  const curve = secondaryPoints('delay', source)
  curve[1].amount = 0.34
  expect(commitSecondary('delay', curve, source)[1]).toEqual({ ...source[1], feedbackScale: 0.34 })
})
