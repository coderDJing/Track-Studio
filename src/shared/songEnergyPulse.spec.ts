// Run: pnpm exec vitest run src/shared/songEnergyPulse.spec.ts
import { describe, expect, it } from 'vitest'
import { measureGrooveV4, measureLowPulseByBeat, measureOffbeatRecurrence } from './songEnergyPulse'

const beatTimes = Array.from({ length: 33 }, (_, i) => i * 0.512)
const interval = 0.016

const makeBass = (pulse: boolean, gain: number, lowShare: number) => {
  const low = new Float64Array(32 * 64 + 1)
  const wide = new Float64Array(low.length)
  for (let i = 0; i + 1 < low.length; i++) {
    const power = gain ** 2 * (pulse && i % 64 < 8 ? 1 : 0.1)
    low[i + 1] = low[i] + power * lowShare
    wide[i + 1] = wide[i] + power
  }
  return { frameMs: 8, lowCumulativePower: low, wideCumulativePower: wide }
}

const accents = (position: (beat: number) => number) => {
  const onsets = new Float64Array(32 * 32 + 2)
  for (let i = 0; i < 32; i++) {
    onsets[32 * i + 1] = 1
    onsets[32 * i + 1 + position(i)] = 0.7
  }
  return { beatTimes, onsets, onsetOffsetFrames: 1 }
}

describe('v19 local rhythmic evidence', () => {
  it('requires both low-frequency presence and modulation, independently of playback gain', () => {
    const pulse = measureLowPulseByBeat(makeBass(true, 1, 0.4), beatTimes)
    expect(pulse[0]).toBe(1)
    expect(pulse[31]).toBe(1)
    expect(measureLowPulseByBeat(makeBass(true, 0.1, 0.4), beatTimes)).toEqual(pulse)
    expect(Math.max(...measureLowPulseByBeat(makeBass(false, 1, 0.9), beatTimes))).toBe(0)
    expect(Math.max(...measureLowPulseByBeat(makeBass(true, 1, 0.001), beatTimes))).toBeLessThan(
      0.01
    )
  })

  it('recognizes recurring swung accents without treating straight kicks or scattered accents as swing', () => {
    const swing = accents((i) => (i % 2 ? 21 : 19))
    const scattered = accents((i) => (Math.floor(i / 4) % 2 ? 9 : 22))
    expect(measureOffbeatRecurrence(swing, interval)[20]).toBe(1)
    expect(Math.max(...measureOffbeatRecurrence(scattered, interval))).toBe(0)
    expect(
      Math.max(
        ...measureOffbeatRecurrence(
          accents(() => 0),
          interval
        )
      )
    ).toBe(0)
  })

  it('uses overlapping bars, and never infers groove from timing alone', () => {
    const sound = accents(() => 21)
    const cells = beatTimes.map(() => Array<number>(12).fill(0))
    const empty = measureGrooveV4({ ...sound, cells }, cells, interval)
    expect(empty.score).toBe(0)
    expect([...empty.local.keys()]).toEqual([0, 4, 8, 12, 16])
    for (const cell of cells) cell[0] = cell[4] = 1
    const swinging = measureGrooveV4({ ...sound, cells }, cells, interval)
    const straight = measureGrooveV4({ ...accents(() => 0), cells }, cells, interval)
    expect(swinging.score).toBeGreaterThan(straight.score!)
    expect(swinging.score! - straight.score!).toBeLessThanOrEqual(8)
  })
})
