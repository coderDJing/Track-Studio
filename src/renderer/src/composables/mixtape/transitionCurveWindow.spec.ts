import { describe, expect, it } from 'vitest'
import { curveWindows, windowPoints, commitWindowPoints } from './transitionCurveWindow'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
import type { MixtapeTrack } from './types'
describe('transition comparison rows', () => {
  it('maps repeated portions of a song to the same source automation', () => {
    const track = { loopSegments: [{ startSec: 2, endSec: 4, repeatCount: 1 }] } as MixtapeTrack
    expect(curveWindows(track, 10, 10, { start: 13, end: 17 })).toEqual([
      { begin: 13, finish: 14, start: 3, end: 4 },
      { begin: 14, finish: 16, start: 2, end: 4 },
      { begin: 16, finish: 17, start: 4, end: 5 }
    ])
  })
  it('creates one handle at each continuous window edge', () => {
    const original = [
      { sec: 0, gain: 1 },
      { sec: 8, gain: 1 }
    ]
    const span = { begin: 2, finish: 6, start: 2, end: 6 }
    const [left, right] = windowPoints('low', original, span)
    const added = { sec: 4, gain: 0.5 }
    expect(commitWindowPoints('low', original, span, [left, added, right], 8)).toEqual([
      original[0],
      left,
      added,
      right,
      original[1]
    ])
  })
  it('preserves both outside slopes and the correct side of each hard cut', () => {
    const p = (sec: number, gain: number) => ({ sec, gain })
    const original = [p(0, 0.4), p(1, 1), p(1, 0.2), p(4, 0.7), p(4, 1), p(6, 0.8)]
    const w = { begin: 11, finish: 14, start: 1, end: 4 }
    const inner = windowPoints('low', original, w)
    expect(inner).toEqual([p(1, 0.2), p(4, 0.7)])
    const next = commitWindowPoints('low', original, w, [inner[0], p(2, 0.5), inner[1]], 6)
    for (const sec of [0.5, 4.5])
      expect(sampleMixEnvelopeAtSec('low', next, sec)).toEqual(
        sampleMixEnvelopeAtSec('low', original, sec)
      )
    expect(sampleMixEnvelopeAtSec('low', next, 2)).toBe(0.5)
  })
})
