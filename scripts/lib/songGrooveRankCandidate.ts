import { measureSongGroovePattern, type RhythmBeat } from '../../src/main/workers/songEnergyGroove'

export const scoreGrooveWithHalfLowInfluence = (
  pattern: NonNullable<ReturnType<typeof measureSongGroovePattern>>
) => {
  const [, mid, high] = pattern.bandScores.map((score) => Math.max(0, 2 * score - 1))
  // Use the same 45:25 balance as v14. Both upper bands must repeat to support this term.
  const upperRegularity = ((45 * mid + 25 * high) / 70) * Math.min(mid, high)
  // Holding the upper bands fixed, any score change due to the low band is exactly halved.
  return (pattern.regularity + upperRegularity) / 2
}

// Keep the existing minimum contrast per bar. Ranking a nearly flat bar would amplify noise.
const rankBar = (values: number[]) => {
  const mean = values.reduce((sum, x) => sum + x, 0) / values.length
  const variance = values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / values.length
  if (variance < 0.12 ** 2) return values

  const sorted = [...values].sort((a, b) => a - b)
  return values.map((value) => {
    const midrank = (sorted.indexOf(value) + sorted.lastIndexOf(value)) / 2
    return midrank / (values.length - 1)
  })
}

export const measureRankedGroovePattern = (beats: readonly RhythmBeat[]) => {
  if (beats.length !== 16 || beats.some((beat) => beat.length !== 12)) return null
  const ranked = beats.map((beat) => [...beat])
  for (let bar = 0; bar < 16; bar += 4) {
    for (let band = 0; band < 3; band++) {
      const start = band * 4
      const values = beats.slice(bar, bar + 4).flatMap((beat) => beat.slice(start, start + 4))
      const ranks = rankBar(values)
      for (let beat = 0; beat < 4; beat++) {
        ranked[bar + beat].splice(start, 4, ...ranks.slice(beat * 4, beat * 4 + 4))
      }
    }
  }
  return measureSongGroovePattern(ranked)
}
