import { describe, expect, it } from 'vitest'
import type { prepareConditionalKickPattern } from '../../src/main/workers/songEnergyKickPattern'
import { MEL_BAND_COUNT } from '../../src/main/workers/songEnergyMel'
import { compareWeakKickGroove } from './songEnergyWeakKickGroove'

const times = Array.from({ length: 34 }, (_, i) => i * 0.5)
const cells = times.map(() => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])
const silent = { frames: new Float32Array(MEL_BAND_COUNT * 40), frameCount: 40 }
function pattern(
  first: number,
  weight: number
): NonNullable<ReturnType<typeof prepareConditionalKickPattern>> {
  const beats = times
    .slice(0, -1)
    .map((timeSeconds, i) => ({ timeSeconds, score: i < 16 ? first : 80 }))
  const baseline = { beats, score: beats.reduce((s, b) => s + b.score, 0) / beats.length }
  return {
    baseline,
    relaxed: baseline,
    offbeatWeight: weight,
    indices: new Map(times.map((t, i) => [t, i])),
    half: new Float64Array(times.length),
    repeatedSupport: null
  }
}
describe('weak on-beat support from groove', () => {
  it('keeps protected tracks and strong or incomplete windows at their v15 scores', () => {
    const protectedTrack = pattern(10, 0.25)
    expect(compareWeakKickGroove(protectedTrack, silent, times, cells, true).combined).toBe(
      protectedTrack.relaxed
    )
    const comparison = compareWeakKickGroove(pattern(0, 0.5), silent, times, cells, true)
    expect(comparison.groove.beats[8].score).toBe(12)
    expect(comparison.combined.beats[8].score).toBe(6)
    expect(comparison.combined.beats.slice(16)).toEqual(comparison.baseline.beats.slice(16))
  })

  it('does not run PCEN in the groove-only arm', () => {
    const invalid = { frames: new Float32Array(0), frameCount: 10 }
    const comparison = compareWeakKickGroove(pattern(10, 0.5), invalid, times, cells, false)
    expect(comparison.combined).toEqual(comparison.groove)
  })
})
