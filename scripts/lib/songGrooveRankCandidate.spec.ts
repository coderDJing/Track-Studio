import { describe, expect, it } from 'vitest'
import { measureSongGroovePattern } from '../../src/main/workers/songEnergyGroove'
import {
  measureRankedGroovePattern,
  scoreGrooveWithHalfLowInfluence
} from './songGrooveRankCandidate'

const makeBeats = (shift: boolean, bands = 3) =>
  Array.from({ length: 16 }, (_, beat) => {
    const bar = Math.floor(beat / 4)
    const cells = Array<number>(12).fill(0)
    for (let band = 0; band < bands; band++) {
      const slot = ((beat % 4) + band + (shift ? bar : 0)) % 4
      cells[4 * band + slot] = beat % 2 === 0 ? 1 : 0.6
    }
    return cells
  })

describe('offline within-bar accent ranks', () => {
  it('distinguishes repeating from displaced accents and single-band repetition', () => {
    expect(measureRankedGroovePattern(makeBeats(false))?.regularity).toBeCloseTo(1)
    expect(measureRankedGroovePattern(makeBeats(true))?.regularity).toBe(0)
    expect(measureRankedGroovePattern(makeBeats(false, 1))?.regularity).toBe(0)
  })

  it('keeps tied slots tied across monotonic changes in accent strength', () => {
    const beats = makeBeats(false)
    const bent = beats.map((row, i) => row.map((value) => value ** (1 + Math.floor(i / 4))))
    expect(measureRankedGroovePattern(bent)).toEqual(measureRankedGroovePattern(beats))
  })

  it('does not create accents in nearly flat bars', () => {
    const flat = makeBeats(false).map((row) => row.map((value) => 0.3 + 0.01 * value))
    expect(measureRankedGroovePattern(flat)?.regularity).toBe(0)
  })
})

describe('offline low-band weighting', () => {
  it('halves the effect of changing low accents while keeping the upper accents fixed', () => {
    const beats = makeBeats(false)
    const original = measureSongGroovePattern(beats)!
    const shifted = makeBeats(true)
    const changed = measureSongGroovePattern(
      beats.map((row, i) => [...shifted[i].slice(0, 4), ...row.slice(4)])
    )!
    expect(original.regularity).toBeGreaterThan(changed.regularity)
    expect(
      scoreGrooveWithHalfLowInfluence(original) - scoreGrooveWithHalfLowInfluence(changed)
    ).toBeCloseTo((original.regularity - changed.regularity) / 2)
  })

  it('preserves perfect repetition, silence and single-band controls', () => {
    expect(
      scoreGrooveWithHalfLowInfluence(measureSongGroovePattern(makeBeats(false))!)
    ).toBeCloseTo(1)
    for (const band of [-1, 0, 1, 2]) {
      const isolated = makeBeats(false).map((row) =>
        row.map((v, i) => (Math.floor(i / 4) === band ? v : 0))
      )
      expect(scoreGrooveWithHalfLowInfluence(measureSongGroovePattern(isolated)!)).toBe(0)
    }
  })
})
