import { expect, it, vi } from 'vitest'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { TransportEntry } from './timelineTransportAudioData'
import { planInputDucking, duckLevel, scheduleDucking } from './studioInputDucking'
const clip: MixtapeSampleClip = {
  id: 'voice',
  laneIndex: 10,
  sourceStartSec: 0,
  sourceEndSec: 3,
  trackId: 'a',
  startSec: 2,
  kind: 'full',
  gainDb: 0
}
function plan(voice = clip, muted = false) {
  const entries = [
    { trackId: 'music', startSec: 0, duration: 15 },
    { trackId: 'sample:voice', startSec: 2, duration: 3 },
    { trackId: 'sample:beat', startSec: 4, duration: 6 },
    { trackId: 'late', startSec: 6, duration: 10 }
  ] as TransportEntry[]
  planInputDucking(entries, [voice], () => muted)
  return entries
}
it('ducks music and regular samples only while the input plays', () => {
  const [song, input, beat, late] = plan()
  expect(song.ducking).toHaveLength(1)
  expect(beat.ducking).toEqual(song.ducking)
  expect(input.ducking).toBeUndefined()
  expect(late.ducking).toBeUndefined()
  expect(plan(clip, true)[0].ducking).toBeUndefined()
  expect(plan({ ...clip, laneIndex: 9 })[0].ducking).toBeUndefined()
  expect(plan({ ...clip, duckDb: 0 })[0].ducking).toBeUndefined()
})
it('seeks within overlapping drops without stacking attenuation', () => {
  const windows = [
    { start: 2, end: 5, gain: 0.5 },
    { start: 3, end: 4, gain: 0.25 }
  ]
  expect(duckLevel(windows, 1)).toBe(1)
  expect(duckLevel(windows, 3.1)).toBe(0.25)
  expect(duckLevel(windows, 2.5)).toBe(0.5)
  expect(duckLevel(windows, 5.175)).toBeCloseTo(0.75)
  const param = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }
  scheduleDucking(windows, param as unknown as AudioParam, 10, 3.1)
  expect(param.setValueAtTime).toHaveBeenCalledWith(0.25, 10)
  expect(param.linearRampToValueAtTime.mock.calls.every(([, t]) => t >= 10)).toBe(true)
  expect(param.linearRampToValueAtTime.mock.calls.at(-1)?.[0]).toBeCloseTo(1)
})
