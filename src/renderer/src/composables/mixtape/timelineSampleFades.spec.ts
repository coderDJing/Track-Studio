import { expect, it, vi } from 'vitest'
import { sampleFades, sampleFadeLevel, readMixtapeSampleClips } from '@shared/mixtapeSampleClips'
import type { TransportEntry } from './timelineTransportAudioData'
import { scheduleSampleFades } from './timelineSampleFades'

it('scales fades proportionally after trimming a sample', () => {
  expect(sampleFades({ fadeInSec: 1, fadeOutSec: 3 }, 2)).toEqual({
    fadeInSec: 0.5,
    fadeOutSec: 1.5
  })
})
it('keeps separate bends through storage and normalizes old or malformed shapes', () => {
  const clip = {
    id: 's',
    trackId: 't',
    kind: 'full',
    sourceStartSec: 0,
    sourceEndSec: 10,
    startSec: 2,
    gainDb: 0,
    fadeInSec: 2,
    fadeOutSec: 4,
    fadeInBend: 0.6,
    fadeOutBend: -0.3
  }
  expect(readMixtapeSampleClips([clip])).toEqual([clip])
  expect(sampleFades({ ...clip, fadeInBend: 9, fadeOutBend: NaN }, 3)).toEqual({
    fadeInSec: 1,
    fadeOutSec: 2,
    fadeInBend: 1
  })
  expect(sampleFades({ ...clip, fadeInSec: 0 }, 10)).not.toHaveProperty('fadeInBend')
})
it('starts within a bent fade at the correct gain, including offline chunk offsets', () => {
  const setValueAtTime = vi.fn(),
    linearRampToValueAtTime = vi.fn()
  const entry = {
    sampleClip: true,
    duration: 8,
    fadeInSec: 2,
    fadeOutSec: 4,
    fadeInBend: 0.6,
    fadeOutBend: -0.4,
    sampleFadeOffset: 0.75
  } as TransportEntry
  const volume = { setValueAtTime, linearRampToValueAtTime } as unknown as AudioParam
  scheduleSampleFades(entry, volume, 10, 0.25)
  expect(setValueAtTime.mock.calls[0][0]).toBeCloseTo(sampleFadeLevel(0.5, 0.6))
  expect(setValueAtTime.mock.calls[0][0]).toBeGreaterThan(0.5)
  expect(linearRampToValueAtTime.mock.calls.find(([, t]) => t === 15)?.[0]).toBeCloseTo(
    sampleFadeLevel(0.5, -0.4)
  )
  expect(linearRampToValueAtTime.mock.calls.at(-1)).toEqual([0, 17])
  setValueAtTime.mockClear()
  scheduleSampleFades(entry, volume, 10, 5.25)
  expect(setValueAtTime.mock.calls[0][0]).toBeCloseTo(sampleFadeLevel(0.5, -0.4))
  expect(setValueAtTime.mock.calls[0][0]).toBeLessThan(0.5)
})
it.each([
  [
    0,
    0,
    [
      [1, 12],
      [0, 18]
    ]
  ],
  [
    1,
    0.5,
    [
      [1, 11],
      [0, 17]
    ]
  ],
  [6, 0.5, [[0, 12]]]
])('schedules an exact fade from offset %s', (offset, initial, ramps) => {
  const setValueAtTime = vi.fn(),
    linearRampToValueAtTime = vi.fn()
  scheduleSampleFades(
    { sampleClip: true, duration: 8, fadeInSec: 2, fadeOutSec: 4 } as TransportEntry,
    { setValueAtTime, linearRampToValueAtTime } as unknown as AudioParam,
    10,
    offset as number
  )
  expect(setValueAtTime.mock.calls[0]).toEqual([initial, 10])
  expect(linearRampToValueAtTime.mock.calls).toEqual(ramps)
})
