import { expect, it } from 'vitest'
import { pairedCurveSwitches, moveCurveSwitch } from './transitionCurveSwitch'
import type { MixtapeTrack } from './types'
function side(id: string, startSec: number, sec: number, rising: boolean) {
  const a = rising ? 0.0001 : 1,
    b = rising ? 1 : 0.0001
  const track = {
    id,
    lowEnvelope: [
      { sec: 0, gain: a },
      { sec, gain: a },
      { sec, gain: b },
      { sec: 16, gain: b }
    ]
  } as MixtapeTrack
  return { item: { track, startSec, laneIndex: +rising, startX: 0, width: 1 }, duration: 16 }
}
it('moves both opposite switches in each source clock without crossing adjacent edits', () => {
  const a = side('a', 0, 7, false),
    b = side('b', 4, 3, true),
    range = { start: 4, end: 12 }
  const [cut] = pairedCurveSwitches([a, b], 'low', range)
  expect(cut.time).toBe(7)
  expect(moveCurveSwitch(cut, 8).map((e) => e.after.map((p) => p.sec))).toEqual([
    [0, 8, 8, 16],
    [0, 4, 4, 16]
  ])
  expect(moveCurveSwitch(cut, 20)[0].after[1].sec).toBeLessThan(12)
  expect(pairedCurveSwitches([a, side('b', 4, 3, false)], 'low', range)).toEqual([])
})
it('moves the matching loop occurrence using the source switch', () => {
  const a = side('a', 0, 7, false),
    b = side('b', 8, 3, true)
  a.item.track.loopSegments = [{ startSec: 6, endSec: 10, repeatCount: 1 }]
  const [cut] = pairedCurveSwitches([a, b], 'low', { start: 10, end: 14 })
  expect(cut.time).toBe(11)
  expect(moveCurveSwitch(cut, 12).map((e) => e.after[1].sec)).toEqual([8, 4])
})
