import { it, expect } from 'vitest'
import {
  studioMixerEffects,
  readStudioTrackBlocks,
  readStudioFxRanges,
  supportsFxBands,
  readSampleStudioFxRanges,
  type StudioFxPoint
} from '@shared/mixtapeStudioTransitionFx'
import { commitSecondary, secondaryPoints } from './studioFxAxis'
import { filterPosition, insertFxEdge, captureFilterPosition } from './studioFilterMotion'
import { traceFxCurve } from './studioFxBend'
import { neutralFxWindow } from './studioFxMonitor'
import { renderStudioFxWindow } from './studioTransitionFxPlan'
import { transGatePath } from './studioFxGrid'

const clock = { timeAt: (beat: number) => beat / 2, beatAt: (sec: number) => sec * 2 }
const curve = [
  { at: 0, amount: 0.2, bend: 0.4, gateWidth: 0.25 },
  { at: 1, amount: 1, gateWidth: 0.75 }
]
const range = { start: 0, end: 1, curve, period: 2, bands: 6 }
it('shares eight frequency-routable mixer effects and validates Trans automation across scopes', () => {
  expect(new Set(studioMixerEffects).size).toBe(8)
  expect(studioMixerEffects.every(supportsFxBands)).toBe(true)
  const block = { id: 't', effect: 'trans', startBeat: 1, endBeat: 3, curve, period: 2, bands: 6 }
  expect(readStudioTrackBlocks([block])).toEqual([block])
  expect(readStudioFxRanges({ trans: range })).toEqual({ trans: range })
  expect(readSampleStudioFxRanges({ trans: range })).toEqual({ trans: range })
  expect(readStudioFxRanges({ gate: range }).gate?.curve).toBeUndefined()
  for (const gateWidth of [-1, NaN, 1.01, '1'])
    expect(
      readStudioTrackBlocks([{ ...block, curve: [{ ...curve[0], gateWidth }, curve[1]] }])[0].curve
    ).toBeUndefined()
})
it('keeps gate width linear across a bent depth envelope, inserts and edits independent points', () => {
  const list = curve.slice()
  insertFxEdge(list, 0.5, false)
  expect(list[1].gateWidth).toBe(0.5)
  expect(list[1].amount).toBeCloseTo(filterPosition(curve, 0.5).amount)
  const edit = secondaryPoints('trans', list)
  edit[1].amount = 0.15
  expect(commitSecondary('trans', edit, list)[1]).toEqual({ ...list[1], gateWidth: 0.15 })
  const motion: StudioFxPoint[] = []
  for (let i = 0; i <= 200; i++)
    captureFilterPosition(motion, { at: i / 200, amount: 0.8, gateWidth: i === 100 ? 1 : 0.5 })
  expect(motion.find((p) => p.gateWidth === 1)?.at).toBe(0.5)
  for (const p of traceFxCurve(curve)) expect(p.gateWidth).toBeCloseTo(0.25 + 0.5 * p.at)
})
it('uses identical timing for monitoring and rendering a partial cycle', () => {
  const window = renderStudioFxWindow(clock, 0.625, 1.625, ['trans'], true, { trans: range })
  expect(window.beatOrigin).toBe(1)
  const live = neutralFxWindow('trans', clock, 1.25, 2)
  expect(live.beatOrigin).toBe(window.beatOrigin)
  expect(live.beats).toEqual(window.beats)
  for (const p of window.lanes.trans!)
    expect(p.gateWidth).toBeCloseTo(0.25 + 0.5 * (p.sec - window.start))
  const timing = { clock, origin: 1.25, length: 2 }
  const flat = [
    { at: 0, amount: 1 },
    { at: 1, amount: 1 }
  ]
  expect(transGatePath(timing, flat, false, 2)).toBe('M37.5000 0H87.5000V100H37.5000Z')
  expect(
    transGatePath(
      timing,
      flat.map((p) => ({ ...p, amount: 0 })),
      true,
      2
    )
  ).toBe('')
})
