import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { readStudioTrackBlocks } from '@shared/mixtapeStudioTransitionFx'
import { deckFilterValue, editDeckFilter, recordDeckFilter } from './studioDeckFilter'
import { captureFilterPosition, filterPosition, punchFilterMotion } from './studioFilterMotion'
import { renderFxCurve, planStudioTransitionFx } from './studioTransitionFxPlan'

it('captures frequency and resonance together and retains unedited boundaries', () => {
  const base = [
    { at: 0, amount: 0 },
    { at: 1, amount: 0 }
  ]
  const motion: (typeof base)[number][] = []
  captureFilterPosition(motion, { at: 0.25, amount: -0.5, q: 0.5 })
  captureFilterPosition(motion, { at: 0.75, amount: 0.5, q: 3.5 })
  const curve = punchFilterMotion(base, motion)
  expect(curve.length).toBe(4)
  expect(filterPosition(curve, 0.5)).toEqual({ at: 0.5, amount: 0, q: 2 })
  const studioTrackBlocks = readStudioTrackBlocks([
    { id: 'xy', effect: 'filter', startBeat: 0, endBeat: 8, curve }
  ])
  const track = {
    ...parseSnapshot({ id: 'deck', filePath: '/a.wav' }, 0, ''),
    bpm: 120,
    studioTrackBlocks
  }
  const win = planStudioTransitionFx(
    [track],
    () => 10,
    () => 10,
    () => 2
  ).get('deck')![0]
  expect(win.lanes.resonance?.[1]).toEqual({ sec: 3, amount: 0.5 })
  expect(win.lanes.resonance?.[2]).toEqual({ sec: 5, amount: 3.5 })
  expect(win.lanes.filter?.[1]).toEqual({ sec: 3, amount: 0.25 })
})
it('persists both halves of the filter and clears a static setting at center', () => {
  const low = readStudioTrackBlocks(editDeckFilter([], 2, 64, 0.25))
  expect(low[0].curve?.[0].amount).toBe(-0.5)
  expect(deckFilterValue(low, 10)).toBe(0.25)
  const high = editDeckFilter(low, 4, 64, 0.9)
  expect(deckFilterValue(high, 50)).toBeCloseTo(0.9)
  expect(editDeckFilter(high, 7, 64, 0.5)).toEqual([])
  expect(readStudioTrackBlocks([{ ...low[0], effect: 'pump' }])[0].curve).toBeUndefined()
})
it('holds a recorded value through a gap between two gestures', () => {
  const take = recordDeckFilter(3, 24)
  take.write(3, 0.2)
  take.write(10, 0.8)
  const block = take.finish(12)!
  expect(deckFilterValue([block], 9)).toBeCloseTo(0.2)
  expect(deckFilterValue([block], 11)).toBeCloseTo(0.8)
})
it('reduces a long recorded filter pass while preserving time and endpoints', () => {
  const take = recordDeckFilter(8, 128)
  for (let n = 0; n <= 500; n++) take.write(8 + n / 10, n / 500)
  const [block] = readStudioTrackBlocks([take.finish(60)])
  expect(block.curve!.length).toBeLessThanOrEqual(128)
  expect(deckFilterValue([block], 7)).toBe(0.5)
  expect(deckFilterValue([block], 8)).toBe(0)
  expect(deckFilterValue([block], 33)).toBeCloseTo(0.5)
  expect(deckFilterValue([block], 59)).toBe(1)
  const edited = editDeckFilter([block], 33, 128, 0.75)
  expect(deckFilterValue(edited, 33)).toBeCloseTo(0.75)
  const lane = renderFxCurve('filter', 52, { start: 0, end: 1, curve: block.curve })
  expect(lane[0]).toEqual([0, 0])
  expect(lane.at(-1)).toEqual([52, 1])
})

type Processor = new (options: { processorOptions: { stage: string; windows: unknown[] } }) => {
  process(
    input: Float32Array[][],
    output: Float32Array[][],
    params: Record<string, Float32Array>
  ): boolean
  port: { onmessage: (e: { data: { effect: string; value: number; bands?: number } }) => void }
}
function rms(hz: number, value: number, bands?: number, preview?: number) {
  let Processor: Processor | undefined
  runInNewContext(
    readFileSync('src/renderer/src/workers/mixtapeStudioTransitionFx.worklet.js', 'utf8'),
    {
      sampleRate: 48000,
      currentTime: 0,
      AudioWorkletProcessor: class {
        port = {}
      },
      registerProcessor(_name: string, type: Processor) {
        Processor = type
      }
    }
  )
  if (!Processor) throw Error('No Studio FX processor')
  const node = new Processor({
    processorOptions: {
      stage: 'filter',
      windows: bands
        ? [
            {
              start: 0,
              end: 1,
              bounded: true,
              bands: { filter: bands },
              lanes: { filter: [{ sec: 0, amount: value }] }
            }
          ]
        : []
    }
  })
  node.port.onmessage({ data: { effect: 'filter', value, bands: preview } })
  const input = Float32Array.from({ length: 24000 }, (_, i) =>
    Math.sin((2 * Math.PI * hz * i) / 48000)
  )
  const out = new Float32Array(input.length)
  node.process([[input]], [[out, new Float32Array(out.length)]], {
    active: Float32Array.of(1),
    timelineOrigin: Float32Array.of(0)
  })
  return Math.sqrt(out.slice(-4800).reduce((sum, x) => sum + x * x, 0) / 4800)
}
it('isolates bass on the left of the dial and highs on the right', () => {
  expect(rms(100, 0.5)).toBeCloseTo(Math.SQRT1_2)
  expect(rms(100, 0.15)).toBeGreaterThan(0.65)
  expect(rms(6000, 0.15)).toBeLessThan(0.002)
  expect(rms(100, 0.85)).toBeLessThan(0.002)
  expect(rms(6000, 0.85)).toBeGreaterThan(0.65)
})
it('processes the selected band without muting the complementary signal', () => {
  expect(rms(80, 0.85, undefined, 4)).toBeCloseTo(rms(80, 0.85, 4), 6)
  expect(rms(80, 0.85, 1, 7)).toBeCloseTo(rms(80, 0.85), 6)
  expect(rms(80, 0.85, 4)).toBeGreaterThan(0.68)
  expect(rms(80, 0.85, 1)).toBeLessThan(0.33)
  expect(rms(8000, 0.15, 1)).toBeGreaterThan(0.65)
})
