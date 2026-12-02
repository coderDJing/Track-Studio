import { describe, expect, it } from 'vitest'
import {
  aggregateSongGrooveWindows,
  buildAlignedSongGrooveBeats,
  buildSongGrooveBeats,
  estimateGrooveGridOffset,
  measureSongGroovePattern,
  summarizeSongGroove
} from './songEnergyGroove'
import { MEL_BAND_COUNT } from './songEnergyMel'

describe('Groove v3 onset alignment', () => {
  const beats = Array.from({ length: 17 }, (_, i) => 0.128 + i * 0.512)
  const makeOnsets = (positions: number[]) => {
    const onsets = new Float64Array(540)
    for (const time of positions) onsets[1 + Math.round(time / 0.016)] = 1
    return onsets
  }

  it('recovers the same attack times from early and late grids', () => {
    const onsets = makeOnsets(beats.slice(0, -1).map((t) => t + 0.032))
    for (const shift of [-0.016, 0, 0.02, 0.048]) {
      const shifted = beats.map((t) => t + shift)
      expect(estimateGrooveGridOffset(onsets, shifted) + shift).toBeCloseTo(0.032, 9)
    }
  })

  it('keeps silence and attacks distributed evenly across subdivision phases centered', () => {
    expect(estimateGrooveGridOffset(makeOnsets([]), beats)).toBe(0)
    const scattered = beats.slice(0, -1).map((time, i) => time + (i % 4) * 0.032)
    expect(estimateGrooveGridOffset(makeOnsets(scattered), beats)).toBeCloseTo(0, 9)
  })

  it('scores the same aligned beat cells in the phrase benchmark and the song summary', () => {
    const frameCount = 540
    const frames = new Float32Array(frameCount * MEL_BAND_COUNT)
    for (const time of beats.slice(0, -1)) {
      const frame = Math.round((time + 0.032) / 0.016) + 1
      frames.fill(1, frame * MEL_BAND_COUNT, (frame + 1) * MEL_BAND_COUNT)
    }
    const mel = { frames, frameCount }
    const { beatTimes, cells } = buildAlignedSongGrooveBeats(mel, beats)
    expect(beatTimes[0] - beats[0]).toBeCloseTo(0.032, 9)
    expect(cells).toEqual([...buildSongGrooveBeats(mel, beatTimes).values()])
    const phrase = measureSongGroovePattern(cells.slice(0, 16))!
    expect(phrase.regularity).toBeGreaterThan(0.99)
    expect(summarizeSongGroove(mel, beats)).toBe(Math.round(100 * phrase.regularity))
  })
})

describe('Groove v2 window aggregation', () => {
  it('retains one window and leaves a recording without a full window unscored', () => {
    expect(aggregateSongGrooveWindows([])).toBeUndefined()
    expect(aggregateSongGrooveWindows([{ duration: 7, regularity: 0.73 }])).toBe(73)
  })

  it('keeps two contrasting windows stable under a microsecond change in duration', () => {
    for (const delta of [-0.000001, 0, 0.000001]) {
      expect(
        aggregateSongGrooveWindows([
          { duration: 8 + delta, regularity: 0.2 },
          { duration: 8, regularity: 0.8 }
        ])
      ).toBe(50)
    }
  })

  it('takes fractional window weights at both quartiles', () => {
    expect(
      aggregateSongGrooveWindows([
        { duration: 2, regularity: 1 },
        { duration: 5, regularity: 0.8 },
        { duration: 3, regularity: 0 }
      ])
    ).toBe(72)
  })
})
