import { it, expect } from 'vitest'
import { buildPumpPoints, fillRiser } from './timelineRhythmFx'
import { resizeTrackAutomation } from './transitionResize'
import { validAutomation } from '@shared/mixtapeTransitionMove'
import type { MixtapeTrack } from './types'
it('recovers between actual grid beats during a tempo change and releases at the range end', () => {
  const points = buildPumpPoints(
    [{ startSec: 0.5, endSec: 1.5, amount: 0.8 }],
    [0, 0.5, 1.1, 1.6],
    0.5
  )
  const lows = points.filter((p) => p.gain < 1)
  expect(lows.map((p) => p.sec)).toEqual([0.504, 1.104])
  expect(lows[0].gain).toBeCloseTo(0.32)
  expect(points.find((p) => Math.abs(p.sec - 0.92) < 1e-6)?.gain).toBe(1)
  expect(points.at(-1)).toEqual({ sec: 1.5, gain: 1 })
})
it('renders the same noise phase when seeking or splitting a render at a fractional beat', () => {
  const range = { startSec: 3, endSec: 5, amount: 0.7 },
    sr = 44100
  const full = new Float32Array(sr * 2),
    offset = 32317,
    partial = new Float32Array(3000)
  fillRiser(full, sr, range, 3)
  fillRiser(partial, sr, range, 3 + offset / sr)
  for (let i = 0; i < partial.length; i += 17) expect(partial[i]).toBeCloseTo(full[offset + i], 6)
  const energy = (s: number) => full.slice(s, s + sr / 8).reduce((a, b) => a + b * b, 0)
  expect(energy(sr * 1.5)).toBeGreaterThan(energy(sr * 0.25) * 8)
  expect(Math.abs(full.at(-1)!)).toBeLessThan(0.001)
})
it('moves both effects with the overlap, preserves independent depths and accepts removing the final range', () => {
  const a = { startSec: 8, endSec: 12, amount: 0.4 },
    b = { startSec: 12, endSec: 16, amount: 0.75 }
  const track = { id: 'a', pumpRanges: [a], riserRanges: [b] } as MixtapeTrack
  const timing = { start: 0, duration: 16, base: 16 }
  const edits = resizeTrackAutomation(
    track,
    timing,
    timing,
    { start: 8, end: 16 },
    { start: 4, end: 16 }
  )
  expect(edits?.map((e) => e.after)).toEqual([
    [{ ...a, startSec: 4, endSec: 10 }],
    [{ ...b, startSec: 10, endSec: 16 }]
  ])
  expect(validAutomation('pumpRanges', [])).toBe(true)
  expect(validAutomation('riserRanges', [a, { ...b, amount: 4 }])).toBe(false)
  expect(validAutomation('pumpRanges', [a, { ...b, startSec: 9 }])).toBe(false)
})
it('varies the pump depth against the selected track grid', () => {
  function trough(shape: 'rise' | 'fall', beat: number) {
    return buildPumpPoints(
      [{ startSec: 0, endSec: 2, amount: 1, shape }],
      [0, 0.5, 1, 1.5],
      0.5
    ).find((point) => point.sec === beat + 0.004)!.gain
  }
  expect(trough('rise', 0.5)).toBeGreaterThan(trough('rise', 1.5))
  expect(trough('fall', 0.5)).toBeLessThan(trough('fall', 1.5))
})
it.each(['swell', 'fall'] as const)('preserves the %s sweep across a seek', (shape) => {
  const rate = 24000,
    full = new Float32Array(rate * 2),
    part = new Float32Array(1234)
  const range = { startSec: 0, endSec: 2, amount: 1, shape }
  fillRiser(full, rate, range, 0)
  const offset = rate + 701
  fillRiser(part, rate, range, offset / rate)
  for (let i = 0; i < part.length; i += 13) expect(part[i]).toBeCloseTo(full[offset + i], 6)
  const energy = (a: number, b: number) => full.slice(a, b).reduce((sum, x) => sum + x * x, 0)
  if (shape === 'swell') {
    expect(energy(0, rate / 2)).toBe(0)
    expect(energy(rate / 2, rate * 1.5)).toBeGreaterThan(1)
    expect(energy(rate * 1.5, rate * 2)).toBe(0)
  } else expect(energy(0, rate / 2)).toBeGreaterThan(energy(rate * 1.5, rate * 2) * 3)
  expect(validAutomation('riserRanges', [range])).toBe(true)
  expect(validAutomation('pumpRanges', [range])).toBe(shape === 'fall')
})
