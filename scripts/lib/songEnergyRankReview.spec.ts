// pnpm exec vitest run scripts/lib/songEnergyRankReview.spec.ts
import { describe, expect, it } from 'vitest'
import type { LevelReplay } from './songEnergyLevelReplay'
import { reviewReversals, reportRankReview } from './songEnergyRankReview'

const replay = (candidate: 'balanced' | 'guarded', scores: number[]): LevelReplay => ({
  scorer: 19,
  candidate,
  dynamic: 0,
  tracks: scores.map((value, i) => {
    const observation = {
      energy: 50 + i,
      drive: 50,
      groove: 60,
      floor: 60,
      confidence: 90,
      kick: 44
    }
    const baseline = { before: observation, after: { ...observation, energy: value } }
    const level = { peak: 1, share: 0.05 + i * 0.01, reductionDb: -1, gain: 0.5 }
    return {
      sha256: i.toString(16).padStart(64, 'a'),
      genre: 'Test',
      gridSignature: 'grid',
      baseline,
      lowCut: baseline,
      level,
      filteredLevel: level,
      missing: 0,
      clips: [],
      contrast: { onBeatDb: 1, pulseDb: i, alignedFraction: i / 10, beats: 16 },
      earlyPulseDb: i,
      latePulseDb: i
    }
  })
})

describe('review B ordering changes against the guarded candidate', () => {
  it('matches by file, tracks new reversals separately and treats ties as ties', () => {
    const b = replay('balanced', [53, 51, 52, 54])
    const c = replay('guarded', [51, 51, 54, 53])
    c.tracks.reverse()
    const { pairs, newReversals } = reviewReversals(b, c)
    expect(pairs.map((p) => [p.original, p.marginB, p.marginC])).toEqual([
      [-2, 1, -3],
      [-1, 2, 0]
    ])
    expect(pairs[0].contrast).toMatchObject({ diff: -2, early: -2, late: -2 })
    expect(newReversals).toBe(1)
    expect(reportRankReview(b, c)).toContain('1 对变成同分')
  })

  it('excludes unavailable measurements without dropping the affected pair', () => {
    const b = replay('balanced', [51, 50])
    const c = replay('guarded', [51, 50])
    c.tracks[0].contrast = null
    expect(reviewReversals(b, c).pairs[0]).toMatchObject({ contrast: null, marginC: 1 })
    expect(reportRankReview(b, c)).toContain('0 对有效低频对照')
  })

  it('rejects duplicates, grid mismatches and changes in the baseline', () => {
    const b = replay('balanced', [52, 51])
    const c = replay('guarded', [50, 51])
    const first = c.tracks[0]
    for (const patch of [
      { gridSignature: 'other' },
      { sha256: c.tracks[1].sha256 },
      { baseline: { ...first.baseline, before: { ...first.baseline.before, energy: 47 } } }
    ]) {
      expect(() =>
        reviewReversals(b, { ...c, tracks: [{ ...first, ...patch }, c.tracks[1]] })
      ).toThrow()
    }
    expect(() => reviewReversals(c, b)).toThrow()
  })
})
