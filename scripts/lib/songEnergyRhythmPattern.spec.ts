import { describe, expect, it } from 'vitest'
import {
  buildSongEnergyRhythmBeats,
  scoreSongEnergyRhythmPattern,
  type RhythmBeat
} from './songEnergyRhythmPattern'

const makePattern = (staggered: boolean, multiband = true): RhythmBeat[] =>
  Array.from({ length: 16 }, (_, beat) => {
    const cells = Array<number>(12).fill(0)
    const offset = staggered ? Math.floor(beat / 4) : 0
    if (beat % 2 === 0) cells[offset] = 1
    if (multiband && beat % 2 === 1) cells[4 + ((offset + 2) % 4)] = 1
    return cells
  })

describe('offline rhythm pattern', () => {
  it('rewards cross-band repetition at the same subdivisions', () => {
    const repeating = scoreSongEnergyRhythmPattern(20, makePattern(false))
    const shifted = scoreSongEnergyRhythmPattern(20, makePattern(true))
    expect(repeating?.bonus).toBeGreaterThan(8)
    expect(shifted?.bonus).toBe(0)
    expect(scoreSongEnergyRhythmPattern(20, makePattern(false, false))?.bonus).toBe(0)
    expect(scoreSongEnergyRhythmPattern(85, makePattern(false))?.kickScore).toBe(85)
  })

  it('preserves an onset halfway between beat lines in the corresponding subdivision', () => {
    const sampleRate = 16000
    const samples = Float32Array.from({ length: sampleRate * 2 }, (_, index) => {
      const time = index / sampleRate
      const elapsed = time - 0.75
      return elapsed >= 0 && elapsed < 0.07
        ? 0.9 * Math.exp(-32 * elapsed) * Math.sin(2 * Math.PI * 700 * elapsed)
        : 0
    })
    const beat = buildSongEnergyRhythmBeats(samples, [0.5, 1, 1.5]).get(0.5)
    expect(beat?.[4 + 2]).toBeGreaterThan(0)
    expect(beat?.[4 + 2]).toBeGreaterThan(beat?.[4] ?? 0)
  })
})
