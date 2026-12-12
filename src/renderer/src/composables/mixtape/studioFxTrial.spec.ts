import { afterEach, it, expect, vi } from 'vitest'
import { placePadPoint, useStudioFxTrial } from './studioFxTrial'
import { attachFxMonitor, previewTrackFx } from './studioFxMonitor'
import type { StudioTransitionFxControls } from './useStudioTransitionFx'
import { readStudioFxRanges } from '@shared/mixtapeStudioTransitionFx'

const path = [
  { at: 0, amount: 0 },
  { at: 0.25, amount: 1 },
  { at: 1, amount: 0 }
]
const position = { at: 0.33, amount: 0.8, gateWidth: 0.65 }
const range = { start: 0.1, end: 0.2, curve: path, bands: 3, period: 1, mix: 0.75 }
const controls = (): StudioTransitionFxControls => ({
  selected: 'trans',
  select: vi.fn(),
  playhead: () => 32,
  apply: vi.fn(),
  active: ['trans'],
  ranges: { trans: range },
  setRange: vi.fn(),
  toggle: vi.fn(),
  busy: false
})
afterEach(() => vi.unstubAllGlobals())
it('places a new block away from the selected one without flattening its automation', () => {
  const fx = { ...controls(), insertBlock: vi.fn(), newRange: () => ({ start: 0.4, end: 0.6 }) }
  placePadPoint(fx, 'trans', range, path, position, 3)
  expect(fx.apply).not.toHaveBeenCalled()
  expect(fx.insertBlock).toHaveBeenCalledWith('trans', {
    ...range,
    start: 0.4,
    end: 0.6,
    curve: [
      { ...position, at: 0 },
      { ...position, at: 1 }
    ]
  })
  expect(fx.ranges.trans?.curve).toHaveLength(3)
})
it('places the remembered value at the current playhead, preserving the other points and settings', () => {
  const fx = controls()
  placePadPoint(fx, 'trans', range, path, position, 0.7)
  const updated = { ...range, curve: [path[0], path[1], { ...position, at: 0.7 }, path[2]] }
  expect(fx.apply).toHaveBeenCalledWith('trans', updated)
  expect(readStudioFxRanges({ trans: updated }).trans).toEqual(updated)
})
it('retains the automation on bounded sample and transition lanes and refuses busy writes', () => {
  const fx = controls()
  placePadPoint(fx, 'trans', range, path, position, -0.2)
  expect(fx.apply).toHaveBeenCalledWith('trans', {
    ...range,
    curve: [{ ...position, at: 0 }, ...path.slice(1)]
  })
  fx.busy = true
  placePadPoint(fx, 'trans', range, path, position, 0.2)
  expect(fx.apply).toHaveBeenCalledTimes(1)
})
class Live {}
function attach() {
  const postMessage = vi.fn()
  const node = { context: new Live(), port: { postMessage } } as unknown as AudioWorkletNode
  const off = attachFxMonitor('t', node, [
    { start: 0, end: 5, beats: [], blockId: 'a', lanes: { trans: [] } }
  ])
  return { postMessage, off }
}
it('holds the latest preview through node recreation and discards overrides without mutating the saved range', () => {
  vi.stubGlobal('AudioContext', Live)
  const first = attach()
  const trial = useStudioFxTrial('t', 'trans', () => range)
  trial.changes.value = { mix: 0.5, period: 0.25, bands: 6 }
  trial.listen('a', { ...position, q: 1 }, false)
  const message = {
    effect: 'trans',
    target: 'a',
    value: 0.4,
    bands: 6,
    period: 0.25,
    gateWidth: 0.65
  }
  expect(first.postMessage).toHaveBeenCalledWith(expect.objectContaining(message))
  previewTrackFx('t', { effect: 'trans', target: 'b', value: 0.1 })
  const late = attach()
  expect(late.postMessage).toHaveBeenCalledWith(expect.objectContaining(message))
  trial.silence()
  expect(trial.sample.value?.gateWidth).toBe(0.65)
  expect(late.postMessage).toHaveBeenLastCalledWith({ effect: 'trans', target: 'a' })
  trial.reset()
  expect(trial.sample.value).toBeUndefined()
  expect(trial.settings.value).toEqual(range)
  expect(range.mix).toBe(0.75)
  previewTrackFx('t', { effect: 'trans', target: 'b' })
  first.off?.()
  late.off?.()
})
