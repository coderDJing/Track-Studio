import { vi, it, expect, afterEach } from 'vitest'
import type { TransportEntry } from './timelineTransportAudioData'
import { auditionFxWindow, connectFxAudition } from './studioFxAudition'
import { createStudioFxNodes } from './timelineStudioTransitionFx'
vi.mock('./timelineStudioTransitionFx', () => ({
  ensureTimelineEffectModules: vi.fn(async () => {}),
  createStudioFxNodes: vi.fn(() => ({
    insert: [{ connect: vi.fn() }],
    schedule: vi.fn(),
    disconnect: vi.fn()
  })),
  connectStudioTransitionEcho: vi.fn()
}))
class Live {
  createGain() {
    return { connect: vi.fn((node) => node), disconnect: vi.fn() }
  }
}
const fx = { start: 0, end: 2, beats: [], lanes: { flanger: [{ sec: 0, amount: 0 }] } }
const entry = { trackId: 'song', sampleClip: true } as TransportEntry
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
it('loads a temporary effect during playback and restores the dry path when the pad closes', async () => {
  vi.stubGlobal('AudioContext', Live)
  const dest = { context: new Live() } as unknown as AudioNode
  const route = connectFxAudition(entry, dest)!
  route.schedule(2, 5)
  const dispose = auditionFxWindow('song', fx)
  await vi.waitFor(() => expect(createStudioFxNodes).toHaveBeenCalledTimes(1))
  const graph = vi.mocked(createStudioFxNodes).mock.results[0].value
  expect(graph.schedule).toHaveBeenCalledWith(2, 5)
  expect(route.input.connect).toHaveBeenCalledWith(graph.insert[0])
  dispose()
  expect(graph.disconnect).toHaveBeenCalledOnce()
  expect(route.input.connect).toHaveBeenLastCalledWith(dest)
  route.disconnect()
})
it('ignores offline jobs, other tracks and stale worklet loads after closing a pad', async () => {
  vi.stubGlobal('AudioContext', Live)
  const dispose = auditionFxWindow('song', fx)
  expect(connectFxAudition(entry, { context: {} } as AudioNode)).toBeUndefined()
  const dest = { context: new Live() } as unknown as AudioNode
  const other = connectFxAudition({ ...entry, trackId: 'other' }, dest)!
  const pending = connectFxAudition(entry, dest)!
  dispose()
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  expect(createStudioFxNodes).not.toHaveBeenCalled()
  pending.disconnect()
  other.disconnect()
})
