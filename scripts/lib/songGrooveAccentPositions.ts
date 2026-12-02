import type { RhythmBeat } from '../../src/main/workers/songEnergyGroove'

const slotStrength = (beat: RhythmBeat, slot: number) =>
  beat[slot] + beat[4 + slot] + beat[8 + slot]

const measureNextBeat = (beats: readonly RhythmBeat[], count: number) => {
  let accentSum = 0
  let gap = 0
  let expectedGap = 0
  for (let i = 0; i + 1 < count; i++) {
    const accent = Math.max(slotStrength(beats[i], 2), slotStrength(beats[i], 3))
    accentSum += accent
    gap += Math.max(0, accent - slotStrength(beats[i + 1], 0))
    // Average over other possible pairings at the same position in the bar, including the
    // observed one. This preserves accent strength and metrical position but removes ordering.
    let comparisonSum = 0
    let comparisons = 0
    for (let j = i % 4; j + 1 < count; j += 4) {
      comparisonSum += Math.max(0, accent - slotStrength(beats[j + 1], 0))
      comparisons++
    }
    expectedGap += comparisonSum / comparisons
  }
  return {
    nextBeatGap: accentSum > 0 ? gap / accentSum : 0,
    nextBeatGapExcess: accentSum > 0 ? (gap - expectedGap) / accentSum : 0
  }
}

// The first row must start on beat one. Use complete bars so all positions have equal exposure.
export const measureGrooveAccentPositions = (beats: readonly RhythmBeat[]) => {
  const count = beats.length - (beats.length % 4)
  if (!count) return null
  let middleOnWeak = 0
  let middleOnStrong = 0
  let onBeat = 0
  let between = 0
  for (let i = 0; i < count; i++) {
    const cells = beats[i]
    if (cells.length !== 12 || cells.some((value) => !Number.isFinite(value) || value < 0))
      return null
    if (i % 2 === 1) middleOnWeak += cells[4]
    else middleOnStrong += cells[4]
    for (let band = 0; band < 3; band++) {
      const start = band * 4
      onBeat += cells[start]
      between += cells[start + 1] + cells[start + 2] + cells[start + 3]
    }
  }
  // Compare average strength per slot. A uniform pattern has zero contrast.
  const contrast = (a: number, b: number) => (a + b > 0 ? (a - b) / (a + b) : 0)
  return {
    backbeat: contrast(middleOnWeak, middleOnStrong),
    betweenBeat: contrast(between / 3, onBeat),
    ...measureNextBeat(beats, count),
    bars: count / 4
  }
}
