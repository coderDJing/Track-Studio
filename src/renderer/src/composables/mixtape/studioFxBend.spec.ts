import { it, expect } from 'vitest'
import { readStudioTrackBlocks } from '@shared/mixtapeStudioTransitionFx'
import { startFxBend, traceFxCurve } from './studioFxBend'
import { filterPosition, punchFilterMotion } from './studioFilterMotion'
import { renderFxCurve } from './studioTransitionFxPlan'
import { sampleFxScope, visibleSampleFx } from './studioSampleFx'

const curve = [
  { at: 0, amount: 0, bend: 0.75, feedbackScale: 0 },
  { at: 1, amount: 1, feedbackScale: 1 }
]
it('persists only the handles and sends the same curve to the SVG and delay worklet', () => {
  const bent = startFxBend(
    [
      { at: 0, amount: 0 },
      { at: 1, amount: 1 }
    ],
    0.33,
    100,
    100
  )!(75)
  const [block] = readStudioTrackBlocks([
    { id: 'b', effect: 'delay', startBeat: 0, endBeat: 4, curve: bent }
  ])
  expect(block.curve).toHaveLength(2)
  expect(filterPosition(block.curve!, 0.5).amount).toBeCloseTo(0.75, 5)
  const rendered = renderFxCurve('delay', 4, { start: 0, end: 1, curve })
  const display = traceFxCurve(curve)
  expect(rendered.length).toBeGreaterThan(10)
  expect(rendered).toEqual(display.map((p) => [p.at * 4, p.amount]))
  for (const p of display) expect(p.feedbackScale).toBeCloseTo(p.at)
})
it('preserves the exponential curve when trimming both ends of a sample', () => {
  const clip = {
    id: 'clip',
    kind: 'full' as const,
    trackId: 'a',
    startSec: 0,
    sourceStartSec: 1,
    sourceEndSec: 3,
    gainDb: 0,
    studioFxRanges: { delay: { start: 0, end: 4, curve } }
  }
  const cut = visibleSampleFx(clip, sampleFxScope(clip, 2)).delay!.curve!
  expect(cut).toHaveLength(2)
  for (const at of [0, 0.25, 0.5, 1]) {
    const value = filterPosition(cut, at)
    expect(value.amount).toBeCloseTo(filterPosition(curve, 0.25 + at / 2).amount, 5)
    expect(value.feedbackScale).toBeCloseTo(0.25 + at / 2)
  }
})
it('retains curvature on both sides of a live punch-in', () => {
  const punched = punchFilterMotion(
    curve,
    [
      { at: 0.3, amount: 0.2 },
      { at: 0.65, amount: 0 }
    ],
    true
  )
  for (const at of [0.15, 0.28, 0.7, 0.9])
    expect(filterPosition(punched, at).amount).toBeCloseTo(filterPosition(curve, at).amount, 5)
})
