import { expect, it, vi } from 'vitest'
import { sampleFades } from '@shared/mixtapeSampleClips'
import type { TransportEntry } from './timelineTransportAudioData'
import { scheduleSampleFades } from './timelineSampleFades'

it('scales fades proportionally after trimming a sample', () => {
  expect(sampleFades({ fadeInSec: 1, fadeOutSec: 3 }, 2)).toEqual({
    fadeInSec: 0.5,
    fadeOutSec: 1.5
  })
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
