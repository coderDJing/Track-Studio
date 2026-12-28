// pnpm exec vitest run scripts/lib/songEnergyBeatContrast.spec.ts
import { describe, expect, it } from 'vitest'
import { measureBeatContrast } from './songEnergyBeatContrast'

const rate = 32000
const grid = { bpm: 120, firstBeatMs: 100 }

function signal(amplitude: (beat: number, phase: number) => number, hz = 65, bpm = grid.bpm) {
  const period = 60 / bpm
  const start = grid.firstBeatMs / 1000
  const pcm = new Float32Array(Math.round(rate * (start + period * 24)))
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate - start
    if (t < 0) continue
    const beat = Math.floor(t / period)
    const phase = t / period - beat
    pcm[i] = amplitude(beat, phase) * Math.sin(2 * Math.PI * hz * t)
  }
  return pcm
}

const pulse = (phase: number) => (phase < 0.15 ? 0.5 * Math.sin((Math.PI * phase) / 0.15) : 0)

describe('beat contrast on raw audio', () => {
  it('distinguishes attacks from sustained bass and tolerates small grid errors', () => {
    const kicks = signal((_, phase) => pulse(phase))
    for (const firstBeatMs of [80, 100, 120]) {
      const measured = measureBeatContrast(kicks, { ...grid, firstBeatMs })
      expect(measured?.pulseDb).toBeGreaterThan(30)
      expect(measured?.onBeatDb).toBeGreaterThan(2)
      expect(measured?.alignedFraction).toBe(1)
    }
    const sustained = measureBeatContrast(
      signal(() => 0.5),
      grid
    )
    expect(sustained?.beats).toBe(24)
    expect(Math.abs(sustained!.pulseDb)).toBeLessThan(0.5)
    expect(sustained?.alignedFraction).toBe(0)
  })

  it('retains negative contrast for offbeats, including at the fastest supported tempo', () => {
    for (const bpm of [120, 139.94, 300]) {
      const after = signal((_, phase) => pulse((phase + 0.5) % 1), 65, bpm)
      const result = measureBeatContrast(after, { ...grid, bpm })
      expect(result?.beats).toBe(24)
      expect(result?.alignedFraction).toBe(0)
      expect(result?.pulseDb).toBeLessThan(-15)
    }
  })

  it('counts recurring strong beats and ignores silence without dropping bass-light beats', () => {
    const raw = signal((beat, phase) => {
      if (beat < 4) return 0
      return beat % 4 ? pulse(phase) : 0.3
    })
    const result = measureBeatContrast(raw, grid)
    expect(result?.beats).toBe(20)
    expect(result?.alignedFraction).toBe(0.75)
    const treble = measureBeatContrast(
      signal((_, phase) => pulse(phase), 4000),
      grid
    )
    expect(treble?.beats).toBe(24)
    expect(treble?.alignedFraction).toBe(0)
    expect(treble?.onBeatDb).toBeLessThan(-20)
  })

  it('gives the same result for a uniform gain change with silent padding', () => {
    const raw = signal((_, phase) => 0.11 + pulse(phase))
    const copy = raw.slice()
    const padded = new Float32Array(raw.length + rate * 6)
    padded.set(
      raw.map((value) => value * 0.1),
      rate * 3
    )
    const a = measureBeatContrast(raw, grid)
    const b = measureBeatContrast(padded, grid)
    if (!a || !b) throw new Error('Missing beat measurements')
    expect(b.beats).toBe(a.beats)
    expect(b.onBeatDb).toBeCloseTo(a.onBeatDb, 5)
    expect(b.pulseDb).toBeCloseTo(a.pulseDb, 5)
    expect(b.alignedFraction).toBe(a.alignedFraction)
    expect(raw.every((value, i) => value === copy[i])).toBe(true)
  })

  it('rejects incomplete or malformed evidence', () => {
    const raw = signal((_, phase) => pulse(phase))
    expect(measureBeatContrast(new Float32Array(rate * 8), grid)).toBeNull()
    expect(measureBeatContrast(raw.subarray(0, rate * 4), grid)).toBeNull()
    expect(measureBeatContrast(raw, { ...grid, bpm: Infinity })).toBeNull()
    expect(measureBeatContrast(raw, { ...grid, firstBeatMs: NaN })).toBeNull()
    raw[0] = NaN
    expect(measureBeatContrast(raw, grid)).toBeNull()
  })
})
