import { describe, it, expect } from 'vitest'
import { clearStudioCurves } from './studioClearCurves'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
import type { MixtapeTrack, MixtapeGainPoint } from './types'
const curve = [
  { sec: 0, gain: 0.25, bend: 0.5 },
  { sec: 12, gain: 0.85 }
]
const song: MixtapeTrack = {
  id: 'x',
  title: '',
  artist: '',
  duration: '',
  mixOrder: 0,
  filePath: '',
  originPath: '',
  midEnvelope: curve,
  vocalEnvelope: curve,
  volumeEnvelope: curve,
  volumeMuteSegments: [{ startSec: 1, endSec: 2 }]
}
const base = { baseDurationSec: 12, localStartSec: 3, localEndSec: 6 }
function check(
  region: typeof base & Parameters<typeof clearStudioCurves>[1],
  inside: number[],
  outside: number[]
) {
  const edits = clearStudioCurves(song, region)
  expect(edits).toHaveLength(3)
  const points = edits[0].after as MixtapeGainPoint[]
  for (const sec of inside) expect(sampleMixEnvelopeAtSec('mid', points, sec)).toBe(1)
  for (const sec of outside)
    expect(sampleMixEnvelopeAtSec('mid', points, sec)).toBeCloseTo(
      sampleMixEnvelopeAtSec('mid', curve, sec),
      4
    )
  expect(
    clearStudioCurves(
      { ...song, midEnvelope: points, volumeEnvelope: undefined, vocalEnvelope: undefined },
      region
    )
  ).toEqual([])
}
describe('clear studio automation', () => {
  it('clears automation as a single reversible batch without deleting mutes', () => {
    const edits = clearStudioCurves(song)
    expect(edits.map((e) => e.field)).toEqual(['midEnvelope', 'vocalEnvelope', 'volumeEnvelope'])
    for (const e of edits) {
      expect(e.before).toEqual(curve)
      expect(e.before).not.toBe(curve)
      expect(e.after).toEqual([])
    }
  })
  it('keeps the shape on either side of a curved segment', () =>
    check(base, [3.1, 4, 5.9], [1, 2.99, 6.01, 9]))
  it('leaves a hidden splice alone', () =>
    check(
      { ...base, cuts: [{ startSec: 4, endSec: 6, pass: 0 }] },
      [3.5, 6.5, 7.5],
      [1, 4.5, 5.5, 9]
    ))
  it('maps selections on repeat passes back to the original seconds', () =>
    check(
      {
        ...base,
        localStartSec: 6.5,
        localEndSec: 7.5,
        loopSegments: [{ startSec: 2, endSec: 6, repeatCount: 2 }]
      },
      [2.6, 3.4],
      [2.4, 4, 6.8, 9]
    ))
  it('does nothing for an empty range', () =>
    expect(clearStudioCurves(song, { ...base, localEndSec: 3 })).toEqual([]))
})
