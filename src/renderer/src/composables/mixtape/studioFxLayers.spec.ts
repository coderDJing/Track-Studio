// pnpm exec vitest run studioFxLayers
import { afterEach, expect, it, vi } from 'vitest'
import { studioFxLayers, chainStudioNodes } from './studioFxLayers'
import { attachFxMonitor, previewTrackFx } from './studioFxMonitor'
import { STUDIO_DELAY_TAIL, type StudioFxWindow } from './studioTransitionFxPlan'
const song: StudioFxWindow = {
  start: 0,
  end: 2,
  bounded: true,
  beats: [],
  blockId: 'one',
  lanes: { pump: [] }
}
const second = { ...song, blockId: 'two' }
const next = { ...song, blockId: 'three', start: 2, end: 4 }
it('shares non-overlapping processors and separates same-effect overlap', () => {
  const other = { ...song, lanes: { flanger: [] } }
  expect(studioFxLayers([song, other, second, next])).toEqual([[song, other, next], [second]])
})
it('allows a previous delay to decay at its own beat rate before reusing its processor', () => {
  const first = { ...song, lanes: { pingPong: [] } }
  const recent = { ...next, lanes: first.lanes }
  const later = {
    ...recent,
    start: first.end + STUDIO_DELAY_TAIL,
    end: first.end + STUDIO_DELAY_TAIL + 1
  }
  expect(studioFxLayers([first, recent, later])).toEqual([[first, later], [recent]])
})
it('keeps filter hold and the next track block independent', () => {
  const filter = { ...song, lanes: { filter: [] }, bounded: false }
  expect(studioFxLayers([filter, { ...next, lanes: filter.lanes }])).toHaveLength(2)
})
class Live {}
afterEach(() => vi.unstubAllGlobals())
function stub() {
  const postMessage = vi.fn()
  const connect = vi.fn()
  return {
    postMessage,
    connect,
    node: { context: new Live(), connect, port: { postMessage } } as unknown as AudioWorkletNode
  }
}
it('chains inline processors in order and returns the input to the previous stage', () => {
  const a = stub(),
    b = stub(),
    dest = stub()
  expect(chainStudioNodes([a.node, b.node], dest.node)).toBe(a.node)
  expect(a.connect).toHaveBeenCalledWith(b.node)
  expect(b.connect).toHaveBeenCalledWith(dest.node)
  expect(chainStudioNodes([], dest.node)).toBe(dest.node)
})
it('routes live gestures only to the selected layer, even if it connects during recording', () => {
  vi.stubGlobal('AudioContext', Live)
  const first = stub(),
    later = stub(),
    deck = stub()
  const off = attachFxMonitor('track', first.node, [song])
  previewTrackFx('track', { effect: 'pump', value: 0.8, target: 'two' })
  const stop = attachFxMonitor('track', later.node, [second])
  const leave = attachFxMonitor('track', deck.node, [], true)
  expect(first.postMessage).not.toHaveBeenCalled()
  expect(later.postMessage).toHaveBeenCalledWith(expect.objectContaining({ value: 0.8 }))
  previewTrackFx('track', { effect: 'pump', target: 'two' })
  previewTrackFx('track', { effect: 'filter', value: 0.4 })
  previewTrackFx('track', { effect: 'filter' })
  expect(later.postMessage).toHaveBeenCalledTimes(2)
  expect(deck.postMessage).toHaveBeenCalledTimes(2)
  off?.()
  stop?.()
  leave?.()
})
