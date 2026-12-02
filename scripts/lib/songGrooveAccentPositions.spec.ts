import { describe, expect, it } from 'vitest'
import { measureGrooveAccentPositions } from './songGrooveAccentPositions'

describe('eight-bar groove accent positions', () => {
  it('separates beats two and four from the spaces between beats', () => {
    const backbeat = Array.from({ length: 8 }, (_, i) => {
      const row = Array<number>(12).fill(0)
      row[4] = i % 2
      return row
    })
    expect(measureGrooveAccentPositions(backbeat)).toMatchObject({
      bars: 2,
      backbeat: 1,
      betweenBeat: -1
    })
    expect(measureGrooveAccentPositions([...backbeat.slice(1), backbeat[0]])?.backbeat).toBe(-1)
    const upbeat = backbeat.map(() => Array.from({ length: 12 }, (_, i) => (i % 4 === 2 ? 1 : 0)))
    expect(measureGrooveAccentPositions(upbeat)).toMatchObject({
      bars: 2,
      backbeat: 0,
      betweenBeat: 1
    })
  })

  it('distinguishes a rest after an accent from the same rest one bar later', () => {
    const make = (swap: boolean) =>
      Array.from({ length: 16 }, (_, beat) => {
        const row = Array<number>(12).fill(0)
        const evenBar = Math.floor(beat / 4) % 2 === 0
        if (beat % 4 === 0 && evenBar) row[2] = 1
        if (beat % 4 === 1 && evenBar !== swap) row[4] = 1
        return row
      })
    const answered = measureGrooveAccentPositions(make(false))!
    const gap = measureGrooveAccentPositions(make(true))!
    expect(answered.betweenBeat).toBe(gap.betweenBeat)
    expect([answered.nextBeatGap, gap.nextBeatGap]).toEqual([0, 1])
    expect([answered.nextBeatGapExcess, gap.nextBeatGapExcess]).toEqual([-0.5, 0.5])
  })

  it('does not invent a next beat beyond the end of the excerpt', () => {
    const cells = Array.from({ length: 8 }, () => Array<number>(12).fill(0))
    cells[7][11] = 1
    expect(measureGrooveAccentPositions(cells)).toMatchObject({
      nextBeatGap: 0,
      nextBeatGapExcess: 0
    })
  })

  it('gives a uniform pattern zero contrast and ignores an incomplete bar', () => {
    const equal = Array.from({ length: 4 }, () => Array<number>(12).fill(0.4))
    const result = measureGrooveAccentPositions([...equal, Array<number>(12).fill(1)])
    expect(result?.bars).toBe(1)
    expect(result?.backbeat).toBe(0)
    expect(result?.betweenBeat).toBeCloseTo(0)
    expect(measureGrooveAccentPositions(equal.slice(0, 3))).toBeNull()
  })
})
