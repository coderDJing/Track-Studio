import { describe, expect, it } from 'vitest'
import { scoreSongEnergyKickRegularity } from './songEnergyKickRegularity'

describe('offline kick regularity', () => {
  it('rewards alternating and four-beat patterns over an irregular arrangement of equal density', () => {
    const irregular = [100, 100, 0, 0, 100, 0, 100, 100, 100, 0, 100, 0, 100, 0, 0, 0]
    const alternating = Array.from({ length: 16 }, (_, index) => (index % 2 === 0 ? 100 : 0))
    const repeatingFour = Array.from({ length: 16 }, (_, index) => (index % 4 < 2 ? 100 : 0))
    const shuffled = scoreSongEnergyKickRegularity(irregular)
    expect(shuffled?.v13KickScore).toBe(50)
    expect(shuffled?.bonus).toBe(0)
    for (const scores of [alternating, repeatingFour]) {
      const result = scoreSongEnergyKickRegularity(scores)
      expect(result).toMatchObject({
        v13KickScore: 50,
        regularity: 1,
        candidateKickScore: 62
      })
      expect(result?.bonus).toBeCloseTo(12, 8)
    }
  })

  it('keeps strong four-on-the-floor and isolated hits at their v13 scores', () => {
    const fourOnTheFloor = Array.from({ length: 16 }, (_, index) => (index % 2 === 0 ? 100 : 80))
    expect(scoreSongEnergyKickRegularity(fourOnTheFloor)).toMatchObject({
      candidateKickScore: 90,
      bonus: 0
    })
    expect(
      scoreSongEnergyKickRegularity([100, ...Array.from({ length: 15 }, () => 0)])?.bonus
    ).toBe(0)
    expect(scoreSongEnergyKickRegularity([0, 100, 0, 100])?.bonus).toBe(0)
  })

  it('uses pre-onset evidence for the bonus while keeping the v13 kick score', () => {
    const kick = Array.from({ length: 16 }, (_, index) => (index % 2 === 0 ? 10 : 0))
    const onset = Array.from({ length: 16 }, (_, index) => (index % 2 === 0 ? 100 : 0))
    expect(scoreSongEnergyKickRegularity(kick)).toMatchObject({ v13KickScore: 5, bonus: 0 })
    expect(scoreSongEnergyKickRegularity(kick, onset)).toMatchObject({
      v13KickScore: 5,
      supportedBeats: 8,
      regularity: 1,
      candidateKickScore: 17
    })
    expect(scoreSongEnergyKickRegularity(kick, onset.slice(1))).toBeNull()
  })
})
