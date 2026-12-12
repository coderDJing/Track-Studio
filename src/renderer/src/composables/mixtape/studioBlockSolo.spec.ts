import { effectScope, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { monitorWindows } from './studioFxMonitor'
import { createBlockSolo } from './studioBlockSolo'
const windows = [
  { blockId: 'first', start: 0, end: 4, lanes: { echo: [] }, beats: [] },
  { blockId: 'second', start: 0, end: 4, lanes: { echo: [] }, beats: [] },
  { start: 0, end: 4, lanes: { reverb: [] }, beats: [] }
]
function fixture(playing = false) {
  const mix = {
    transportPlaying: ref(playing),
    playheadSec: ref(1),
    transportDecoding: ref(false),
    mixtapePlaylistId: ref('A'),
    transitionAudio: { seek: vi.fn() },
    startTransportFrom: vi.fn(async () => {}),
    handleTransportStop: vi.fn()
  }
  const scope = effectScope()
  const solo = scope.run(() => createBlockSolo(mix, () => false))!
  return { mix, scope, solo }
}
it('solos one of two overlapping echoes by block ID in the live mix only', () => {
  const { scope, solo, mix } = fixture()
  const release = solo.hold({ trackId: 'song', effect: 'echo', blockId: 'second' }, 2, 4)!
  expect(mix.startTransportFrom).toHaveBeenCalledWith(2)
  expect(monitorWindows('song', windows, true)).toEqual([windows[1]])
  expect(monitorWindows('other', windows, true)).toHaveLength(0)
  expect(monitorWindows('song', windows, false)).toBe(windows)
  release()
  expect(mix.handleTransportStop).toHaveBeenCalledOnce()
  expect(mix.transitionAudio.seek).toHaveBeenCalledWith(1)
  expect(monitorWindows('song', windows, true)).toBe(windows)
  scope.stop()
})
it('continues playing on release and drops a stale solo on project switch', () => {
  const { mix, scope, solo } = fixture(true)
  const target = { trackId: 'sample:0', effect: 'reverb' as const }
  const release = solo.hold(target, 0, 4)!
  expect(monitorWindows(target.trackId, windows, true)).toEqual([windows[2]])
  mix.playheadSec.value = 2
  release()
  expect(mix.startTransportFrom).toHaveBeenLastCalledWith(2)
  const cancel = solo.hold(target, 0, 4)!
  mix.mixtapePlaylistId.value = 'B'
  cancel()
  expect(mix.startTransportFrom).toHaveBeenCalledTimes(3)
  expect(monitorWindows(target.trackId, windows, true)).toBe(windows)
  scope.stop()
})
