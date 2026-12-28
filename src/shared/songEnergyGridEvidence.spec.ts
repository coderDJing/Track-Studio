// Run: pnpm exec vitest run src/shared/songEnergyGridEvidence.spec.ts
import { describe, expect, it } from 'vitest'
import { resolveSongEnergyBeatTimeline } from './songEnergyBeatGrid'
import { refineSongEnergyTimeline } from './songEnergyGridEvidence'
import { scoreSongEnergyFeatures, type SongEnergyFeatureSequence } from './songEnergyScoring'
import { createSongBeatGridMapV2FromClips } from './songBeatGridMapV2'

const duration = 96
const frameIntervalSec = 0.008

// Cumulative 8 ms energy bins and independent onset evidence. No decoder or model assets.
function pulseFeatures(
  bpm: number,
  firstSec = 0,
  until = duration,
  alternate = 1
): SongEnergyFeatureSequence {
  const frameCount = duration / frameIntervalSec
  const power = new Float64Array(frameCount + 1)
  const frameRms = new Float32Array(frameCount)
  const onsetFlux = new Float32Array(frameCount)
  const constant = (n: number) => new Float32Array(frameCount).fill(n)
  for (let i = 0; i < frameCount; i++) {
    const sec = i * frameIntervalSec
    const beat = ((sec - firstSec) * bpm) / 60
    const phase = ((beat - Math.floor(beat)) * 60) / bpm
    const amplitude = Math.floor(beat) % 2 === 0 ? 1 : alternate
    const present = beat >= 0 && sec < until
    frameRms[i] = present && phase < 0.08 ? amplitude * 0.25 : 0.03
    onsetFlux[i] = present && phase < frameIntervalSec ? amplitude * 0.5 : 0
    power[i + 1] = power[i] + frameRms[i] ** 2
  }
  return {
    durationSec: duration,
    frameCount,
    frameIntervalSec,
    frameRms,
    kWeightedRms: frameRms,
    spectralFullness: constant(1),
    lowBandRatios: constant(0.6),
    presenceLevel: constant(1),
    airLevel: constant(0.4),
    onsetFlux,
    highBandFlux: onsetFlux,
    roughness: constant(0.25),
    kickEnvelope: { frameMs: 8, lowCumulativePower: power, wideCumulativePower: power }
  }
}

const grid = (bpm: number, firstBeatMs = 0) =>
  resolveSongEnergyBeatTimeline({ bpm, firstBeatMs }, duration)!

describe('v19 local pulse alignment', () => {
  it.each([119, 121, 60, 240])('recovers 120 BPM from %i without mutating the source', (bpm) => {
    const source = grid(bpm)
    const original = [...source.beatTimes]
    const { timeline, confidencePenalty } = refineSongEnergyTimeline(pulseFeatures(120), source)
    expect(source.beatTimes).toEqual(original)
    expect(source.effectiveBpm).toBe(bpm)
    expect(timeline).toEqual(grid(120))
    expect(confidencePenalty).toBeGreaterThan(0)
  })

  it('wraps a corrected phase exactly on the beat back to zero and keeps the first beat', () => {
    const expected = grid(120)
    const features = pulseFeatures(120)
    for (const offset of [80, 250, 400]) {
      const { timeline } = refineSongEnergyTimeline(features, grid(120, offset))
      expect(timeline).toEqual(expected)
    }
    const precise = grid(128, 35.779)
    expect(precise.beatTimes[0]).toBe(0.035779)
    const corrected = refineSongEnergyTimeline(pulseFeatures(128, 0.035779), grid(127, 35.779))
    expect(corrected.timeline.beatTimes[0]).toBe(0.035779)
  })

  it('keeps an already aligned slow or fast pulse and skips implausible tempo changes', () => {
    for (const bpm of [64, 128, 240]) {
      const source = grid(bpm)
      expect(refineSongEnergyTimeline(pulseFeatures(bpm), source).timeline).toBe(source)
    }
    const unrelated = grid(117, 180)
    expect(refineSongEnergyTimeline(pulseFeatures(130), unrelated).timeline).toBe(unrelated)
  })

  it('does not double a slow pulse when weaker syncopated hits give a near tie', () => {
    const slow = grid(60)
    const ambiguous = pulseFeatures(120, 0, duration, 0.48)
    expect(refineSongEnergyTimeline(ambiguous, slow).timeline).toBe(slow)
  })

  it('rejects continuous low end and isolated passages with no support elsewhere', () => {
    const source = grid(119)
    for (const features of [pulseFeatures(120, 0, 0), pulseFeatures(120, 0, duration / 3)]) {
      expect(refineSongEnergyTimeline(features, source).timeline).toBe(source)
    }
  })

  it('preserves dynamic segments and discontinuous beat ordinals', () => {
    const beatGridMapAudio = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 119, downbeatBeatOffset: 0 },
        { startSec: 48, anchorSec: 48, bpm: 121, downbeatBeatOffset: 0 }
      ],
      'manual'
    )!
    const original = resolveSongEnergyBeatTimeline({ beatGridMapAudio }, duration)!
    const beatLines = grid(119).beatTimes.map((sec, i) => ({
      sec,
      beatOrdinal: i < 30 ? i : i + 1
    }))
    const discontinuous = resolveSongEnergyBeatTimeline({ beatLines }, duration)!
    for (const source of [original, discontinuous]) {
      expect(refineSongEnergyTimeline(pulseFeatures(120), source).timeline).toBe(source)
    }
  })

  it('applies the same pulse to structural windows and rhythm, with lower confidence after repair', () => {
    const features = pulseFeatures(120)
    const analyze = (bpm: number) => scoreSongEnergyFeatures(features, { bpm, firstBeatMs: 0 })!
    const baseline = analyze(120)
    const repaired = analyze(119)
    expect(repaired.analysis.energyCurve).toEqual(baseline.analysis.energyCurve)
    expect(repaired.analysis.grooveScore).toBe(baseline.analysis.grooveScore)
    expect(repaired.analysis.dancefloorScore).toBe(baseline.analysis.dancefloorScore)
    expect(repaired.analysis.confidence).toBeLessThan(baseline.analysis.confidence)
  })
})
