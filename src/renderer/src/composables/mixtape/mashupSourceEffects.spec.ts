import { expect, it } from 'vitest'
import type { MixtapeTrack } from './types'
import { mashupEffectStart, mashupSourceEffects } from './mashupSourceEffects'
import type { EchoOut } from '@shared/mixtapeEchoOut'

it('keeps a connected sweep, riser and the original two beats of a roll before the trim', () => {
  const echoes: EchoOut[] = [{ kind: 'roll', startSec: 8, endSec: 11, beatSec: 0.4 }]
  const track = {
    filterOuts: [{ startSec: 10, cutSec: 13, endSec: 14 }],
    riserRanges: [{ startSec: 13.5, endSec: 19, amount: 0.5, shape: 'fall' }]
  } as MixtapeTrack
  const start = mashupEffectStart(track, echoes, 18, 0.5)
  expect(start).toBe(7)
  expect(mashupSourceEffects(track, echoes, start, 19, 0.5)).toEqual({
    filterOuts: [{ startSec: 3, cutSec: 6, endSec: 7 }],
    riserRanges: [{ startSec: 6.5, endSec: 12, amount: 0.5, shape: 'fall' }],
    echoOuts: [{ kind: 'roll', startSec: 1, endSec: 4, beatSec: 0.5 }]
  })
})

it('includes a ringing tail at the cue and keeps performed-time effects once across repeated bars', () => {
  const echoes: EchoOut[] = [{ startSec: 8, endSec: 8.2, beatSec: 0.5 }]
  const track = {
    pumpRanges: [
      { startSec: 1, endSec: 4, amount: 0.3 },
      { startSec: 12, endSec: 20, amount: 1, shape: 'rise' },
      { startSec: 21, endSec: 25, amount: 1 }
    ]
  } as MixtapeTrack
  const from = mashupEffectStart(track, echoes, 9, 0.5)
  expect(from).toBe(7.5)
  expect(mashupSourceEffects(track, echoes, from, 16, 0.5)).toEqual({
    pumpRanges: [{ startSec: 4.5, endSec: 12.5, amount: 1, shape: 'rise' }],
    echoOuts: [{ startSec: 0.5, endSec: 0.7, beatSec: 0.5 }]
  })
  expect(mashupEffectStart(track, echoes, 10, 0.5)).toBe(10)
})
