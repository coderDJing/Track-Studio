// pnpm exec vitest run studioFreeFxTake
import { it, expect } from 'vitest'
import { cropFreeFxTake, freeFxRamp } from './studioFreeFxTake'
import { punchFilterMotion } from './studioFilterMotion'
import { readStudioTrackBlocks } from '@shared/mixtapeStudioTransitionFx'
const start = { start: 0.1, end: 1, mix: 0.75, bands: 3 }
const dry = [
  { at: 0, amount: 0 },
  { at: 1, amount: 0 }
]
it('keeps both punches and removes empty beats, using musical time inside the take', () => {
  const ramp = freeFxRamp(400)
  const first = punchFilterMotion(dry, [{ at: 0.1, amount: 0.8, pitch: 4 }], true, ramp)
  const both = punchFilterMotion(first, [{ at: 0.15, amount: 0.9, pitch: -7 }], true, ramp)
  const project = (t: number) => 0.1 + 0.9 * t * t
  const result = cropFreeFxTake(start, both, 0.1, 0.15, 400, project)
  expect(result.start).toBeCloseTo(project(0.1 - ramp), 8)
  expect(result.end).toBeCloseTo(project(0.15 + ramp), 8)
  expect(result.curve?.map((p) => p.amount)).toEqual([0, 0.8, 0, 0, 0.9, 0])
  expect(result.curve?.[1].pitch).toBe(4)
  expect(result.curve?.at(-2)?.pitch).toBe(-7)
  expect(result.curve?.[0].at).toBe(0)
  expect(result.curve?.at(-1)?.at).toBe(1)
  expect(result.bands).toBe(3)
  expect(result.mix).toBe(0.75)
})
it.each([0, 0.5, 1])('saves a single touch at %i as a valid block', (at) => {
  const curve = punchFilterMotion(dry, [{ at, amount: 0.7 }], true, freeFxRamp(128))
  const take = cropFreeFxTake(start, curve, at, at, 128, (x) => x)
  expect(take.end).toBeGreaterThan(take.start)
  const block = readStudioTrackBlocks([
    {
      id: 'p',
      effect: 'pump',
      startBeat: take.start * 128,
      endBeat: take.end * 128,
      curve: take.curve
    }
  ])
  expect(block[0]?.curve?.some((p) => p.amount === 0.7)).toBe(true)
})
