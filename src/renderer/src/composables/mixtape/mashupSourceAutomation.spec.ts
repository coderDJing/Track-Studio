import { expect, it } from 'vitest'
import { mashupSourceAutomation } from './mashupSourceAutomation'
import type { MixtapeTrack } from './types'

it('rebases a trimmed curve and repeats its gain and mute range for a rendered loop', () => {
  const track = {
    midEnvelope: [
      { sec: 0, gain: 1 },
      { sec: 20, gain: 0.5 }
    ],
    volumeMuteSegments: [{ startSec: 5, endSec: 7 }]
  } as MixtapeTrack
  const sections = [
    { baseStartSec: 4, baseEndSec: 8, displayStartSec: 12, displayEndSec: 16 },
    { baseStartSec: 4, baseEndSec: 8, displayStartSec: 16, displayEndSec: 20 }
  ]
  const edits = mashupSourceAutomation(track, sections, 12)
  expect(edits.midEnvelope?.map((p) => p.sec)).toEqual([0, 4, 4, 8])
  expect(edits.midEnvelope?.map((p) => p.gain)).toEqual([0.9, 0.8, 0.9, 0.8])
  expect(edits.volumeMuteSegments).toEqual([
    { startSec: 1, endSec: 3 },
    { startSec: 5, endSec: 7 }
  ])
  expect(track.midEnvelope).toEqual([
    { sec: 0, gain: 1 },
    { sec: 20, gain: 0.5 }
  ])
})

it('keeps hard switches inside a cut and starts on the new value when the cue is the switch', () => {
  const track = {
    bassEnvelope: [
      { sec: 0, gain: 1 },
      { sec: 4, gain: 1 },
      { sec: 4, gain: 0.0001 },
      { sec: 6, gain: 0.0001 },
      { sec: 6, gain: 1 },
      { sec: 10, gain: 1 }
    ]
  } as MixtapeTrack
  const sections = [{ baseStartSec: 4, baseEndSec: 9, displayStartSec: 12, displayEndSec: 17 }]
  expect(mashupSourceAutomation(track, sections, 12).bassEnvelope).toEqual([
    { sec: 0, gain: 0.0001 },
    { sec: 2, gain: 0.0001 },
    { sec: 2, gain: 1 },
    { sec: 5, gain: 1 }
  ])
})
