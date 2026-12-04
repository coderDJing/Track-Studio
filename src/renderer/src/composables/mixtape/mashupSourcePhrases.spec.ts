import { describe, expect, it } from 'vitest'
import { mashupRuleScore, mashupShortlist, unindexedSourcePairs } from './mashupRanking'
import { rankSourcePhrases } from './mashupSourcePhrases'

describe('whole-track mashup phrase suggestions', () => {
  const spans = Array.from({ length: 17 }, (_, i) => ({ start: i * 2, end: i * 2 + 16, bars: 8 }))
  it('prefers the complete vocal line and ignores a loud isolated beat', () => {
    const peaks = Array.from({ length: 480 }, (_, i) =>
      i === 40 ? 1 : i >= 160 && i < 320 ? 0.15 : 0
    )
    expect(rankSourcePhrases(spans, peaks, undefined, [{ sec: 0 }], 8, () => 0.5)[0].start).toBe(16)
    expect(
      rankSourcePhrases(
        spans,
        peaks.map(() => 0),
        undefined,
        [{ sec: 0 }],
        8,
        () => 0.5
      )
    ).toEqual([])
  })
  it('moves away from a marked downbeat that would cut a held note, even if a single bin dips', () => {
    const peaks = Array.from({ length: 480 }, (_, i) =>
      i >= 120 && i < 280 && i !== 139 ? 0.25 : 0
    )
    const choices = rankSourcePhrases(spans, peaks, undefined, [{ sec: 14 }], 8, () => 0.5)
    expect(choices).toEqual([{ start: 12, end: 28, bars: 8 }])
  })
  it('accepts a sustained reverb dip at a phrase boundary, but rejects one quiet bin or a single peak', () => {
    const phrase = [{ start: 16, end: 32, bars: 8 }]
    const levels = Array(480).fill(0.24)
    for (const edge of [160, 320]) levels.fill(0.05, edge - 1, edge + 1)
    const select = (bins: number[]) => rankSourcePhrases(phrase, bins, undefined, [], 8, () => 0.5)
    expect(select(levels)).toEqual(phrase)
    levels[159] = 0.24
    expect(select(levels)).toEqual([])
    const held = Array(480).fill(0.05)
    held[162] = held[322] = 0.24
    expect(select(held)).toEqual([])
  })
  it('chooses an intact half-length phrase when a full window cuts a line or leaves long silence at the edges', () => {
    const song = Array.from({ length: 640 }, (_, i) => (i >= 160 && i < 320 ? 0.2 : 0))
    const full = Array.from({ length: 17 }, (_, i) => ({ start: 2 * i, end: 2 * i + 32, bars: 16 }))
    expect(rankSourcePhrases([...full, ...spans], song, undefined, [], 16, () => 0.5)).toEqual([
      { start: 16, end: 32, bars: 8 }
    ])
    const long = song.map((_, i) => (i >= 160 && i < 480 ? 0.2 : 0))
    expect(rankSourcePhrases([...full, ...spans], long, undefined, [], 16, () => 0.5)[0]).toEqual({
      start: 16,
      end: 48,
      bars: 16
    })
  })
  it('leaves automatic selection empty if both ends fall inside an uninterrupted vocal', () => {
    expect(
      rankSourcePhrases(spans, Array(480).fill(0.25), undefined, [{ sec: 16 }], 8, () => 0.5)
    ).toEqual([])
  })
  it('finds a backing with room for vocals and offers distinct alternative starts', () => {
    const peaks = Array(480).fill(0.4)
    const voice = peaks.map((_, i) => (i < 240 ? 0.8 : 0))
    const starts = rankSourcePhrases(spans, peaks, voice, [{ sec: 32 }], 8, () => 0.5).map(
      (s) => s.start
    )
    expect(starts[0]).toBe(32)
    expect(starts.length).toBeGreaterThan(1)
    for (const a of starts)
      for (const b of starts) if (a !== b) expect(Math.abs(a - b)).toBeGreaterThanOrEqual(12)
  })
})

it('compares distinct phrase windows before adjacent versions and accounts for the actual shift and stretch', () => {
  const make = (filePath: string, start: number, placementFit: number) => ({
    filePath,
    start,
    placementFit,
    title: filePath,
    key: '7B',
    bpm: 120,
    bar: 1,
    shift: 0,
    speed: 1
  })
  const points = [make('a', 10, 1), make('a', 11, 0.99), make('a', 30, 0.95), make('b', 0, 1)]
  expect(mashupShortlist(points, 16)).toEqual([0, 3, 2, 1])
  expect(mashupRuleScore(0.8, points[0], 6)).toBeCloseTo(0.8)
  expect(mashupRuleScore(0.8, { ...points[0], shift: -2, speed: 1.06 }, 6)).toBeCloseTo(0.65)
})

it('keeps each unindexed source in contention when the initial shortlist contains twenty songs', () => {
  const matches = Array.from({ length: 20 }, (_, i) =>
    [0, 1].flatMap((sourceChoice) =>
      [0.6, 0.9].map((placementFit) => ({
        filePath: String(i),
        title: String(i),
        bar: 1,
        start: 0,
        bpm: 120,
        key: '',
        shift: 0,
        placementFit,
        sourceChoice
      }))
    )
  ).flat()
  const byRule = unindexedSourcePairs(matches)
  expect(byRule).toHaveLength(40)
  expect(byRule.every((i) => matches[i].placementFit === 0.9)).toBe(true)
  expect(mashupShortlist(matches, 16)).toHaveLength(20)
  expect(unindexedSourcePairs(matches.map((m) => ({ ...m, indexedFit: 0.8 })))).toEqual([])
})
