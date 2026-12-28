// Run: pnpm exec vitest run src/shared/songEnergyScoring.spec.ts
import { describe, expect, it } from 'vitest'
import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  getSongEnergyAnalysisScore,
  hasUsableSongEnergyAnalysis,
  isRetiredSongEnergyVersion
} from './songEnergy'
import { hasRequiredSongEnergyAnalysis } from './songAnalysisCompleteness'
import type { SongEnergyBeatTimeline } from './songEnergyBeatGrid'
import { scoreSongEnergyFeatures, type SongEnergyFeatureSequence } from './songEnergyScoring'
import {
  SONG_ENERGY_ANALYSIS_SAMPLE_RATE,
  extractSongEnergyFeatureSequence
} from '../main/workers/songEnergyMel'

const SR = SONG_ENERGY_ANALYSIS_SAMPLE_RATE

const extractFeatures = (rawPcm: Float32Array) =>
  extractSongEnergyFeatureSequence({
    normalizedSamples: normalizeRms(rawPcm, -18),
    rawSamples: rawPcm,
    sampleRate: SR
  })

function createPrng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000 - 0.5
  }
}

function normalizeRms(pcm: Float32Array, targetDb = -18) {
  let sq = 0
  for (let i = 0; i < pcm.length; i += 1) sq += pcm[i] * pcm[i]
  const rms = Math.sqrt(sq / Math.max(1, pcm.length))
  if (rms < 1e-6) return pcm
  const target = Math.pow(10, targetDb / 20)
  const gain = target / rms
  const out = new Float32Array(pcm.length)
  for (let i = 0; i < pcm.length; i += 1) {
    out[i] = Math.max(-0.99, Math.min(0.99, pcm[i] * gain))
  }
  return out
}

function addKick(buf: Float32Array, timeSec: number, gain = 0.85, decaySec = 0.14) {
  const start = Math.floor(timeSec * SR)
  const len = Math.floor(0.22 * SR)
  let phase = 0
  for (let i = 0; i < len && start + i < buf.length; i += 1) {
    const t = i / SR
    const freq = 48 + 115 * Math.exp(-t / 0.018)
    phase += (2 * Math.PI * freq) / SR
    const env = Math.exp(-t / decaySec)
    buf[start + i] += gain * env * Math.sin(phase)
  }
}

function addHiHat(
  buf: Float32Array,
  timeSec: number,
  gain = 0.35,
  decaySec = 0.055,
  rand: () => number
) {
  const start = Math.floor(timeSec * SR)
  const len = Math.floor(decaySec * 3.2 * SR)
  for (let i = 0; i < len && start + i < buf.length; i += 1) {
    const t = i / SR
    const env = Math.exp(-t / decaySec)
    const carrier =
      0.5 * Math.sin(2 * Math.PI * 9400 * t) +
      0.35 * Math.sin(2 * Math.PI * 11750 * t) +
      0.25 * Math.sin(2 * Math.PI * 13600 * t)
    buf[start + i] += gain * env * (0.45 * carrier + 0.85 * rand() * carrier * 2)
  }
}

function addSnare(buf: Float32Array, timeSec: number, gain = 0.65, rand: () => number) {
  const start = Math.floor(timeSec * SR)
  const len = Math.floor(0.18 * SR)
  for (let i = 0; i < len && start + i < buf.length; i += 1) {
    const t = i / SR
    const body = Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * 195 * t)
    const snap =
      Math.exp(-t / 0.085) *
      rand() *
      (1 + 0.8 * Math.sin(2 * Math.PI * 4200 * t) + 0.6 * Math.sin(2 * Math.PI * 8800 * t))
    buf[start + i] += gain * (0.45 * body + 0.75 * snap)
  }
}

function buildMinimalTechno(durationSec = 40, bpm = 130, includeHighBand = true) {
  const buf = new Float32Array(Math.floor(durationSec * SR))
  const rand = createPrng(101)
  const beatSec = 60 / bpm
  const totalBeats = Math.floor(durationSec / beatSec)
  for (let b = 0; b < totalBeats; b += 1) {
    const t0 = b * beatSec
    addKick(buf, t0, 0.88, 0.14)
    for (let sub = 1; sub <= 3; sub += 1) {
      const ts = t0 + (sub * beatSec) / 4
      const idx0 = Math.floor(ts * SR)
      const len = Math.floor(0.08 * SR)
      for (let i = 0; i < len && idx0 + i < buf.length; i += 1) {
        const t = i / SR
        buf[idx0 + i] += 0.32 * Math.exp(-t / 0.055) * Math.sin(2 * Math.PI * 56 * t)
      }
    }
    if (includeHighBand) {
      addHiHat(buf, t0 + beatSec * 0.5, 0.42, 0.075, rand)
      for (let sub = 0; sub < 4; sub += 1) {
        addHiHat(buf, t0 + (sub * beatSec) / 4, sub % 2 === 0 ? 0.16 : 0.24, 0.025, rand)
      }
    }
  }
  return normalizeRms(buf, -18)
}

function buildPeakTimeDrop(durationSec = 48, bpm = 128) {
  const buf = new Float32Array(Math.floor(durationSec * SR))
  const rand = createPrng(202)
  const beatSec = 60 / bpm
  const totalBeats = Math.floor(durationSec / beatSec)
  for (let b = 0; b < totalBeats; b += 1) {
    const t0 = b * beatSec
    const inBreakdown = t0 >= 15 && t0 < 24
    const inDrop = t0 >= 24 && t0 < 42
    if (!inBreakdown) {
      addKick(buf, t0, inDrop ? 0.95 : 0.72, 0.15)
      if (b % 2 === 1) addSnare(buf, t0, inDrop ? 0.55 : 0.3, rand)
      addHiHat(buf, t0 + beatSec * 0.5, inDrop ? 0.46 : 0.22, 0.07, rand)
      if (inDrop) {
        for (let sub = 0; sub < 4; sub += 1) {
          addHiHat(buf, t0 + (sub * beatSec) / 4, 0.24, 0.03, rand)
        }
      }
    }
  }
  for (let i = 0; i < buf.length; i += 1) {
    const t = i / SR
    const inBreakdown = t >= 15 && t < 24
    const inDrop = t >= 24 && t < 42
    if (inBreakdown) {
      const riserProgress = Math.max(0, (t - 19) / 5)
      buf[i] +=
        0.11 * Math.sin(2 * Math.PI * 220 * t) +
        0.08 * Math.sin(2 * Math.PI * 330 * t) +
        0.22 * riserProgress * riserProgress * rand() * Math.sin(2 * Math.PI * 9500 * t)
    } else if (inDrop) {
      const beatPhase = (t % beatSec) / beatSec
      const sidechain = 0.25 + 0.75 * Math.min(1, beatPhase * 2.2)
      const lead =
        0.24 * Math.sin(2 * Math.PI * 261.6 * t) +
        0.2 * Math.sin(2 * Math.PI * 264.1 * t) +
        0.18 * Math.sin(2 * Math.PI * 523.2 * t) +
        0.15 * Math.sin(2 * Math.PI * 528.5 * t) +
        0.14 * Math.sin(2 * Math.PI * 1046 * t) +
        0.1 * Math.sin(2 * Math.PI * 2100 * t)
      buf[i] += sidechain * Math.tanh(lead * 2.4) * 0.48
    }
  }
  return normalizeRms(buf, -18)
}

function buildBreakbeatSparseKick(durationSec = 40, bpm = 140) {
  const buf = new Float32Array(Math.floor(durationSec * SR))
  const rand = createPrng(303)
  const beatSec = 60 / bpm
  const barSec = beatSec * 4
  const totalBars = Math.floor(durationSec / barSec)
  for (let bar = 0; bar < totalBars; bar += 1) {
    const b0 = bar * barSec
    addKick(buf, b0, 0.9, 0.15)
    addKick(buf, b0 + beatSec * 2.5, 0.86, 0.14)
    if (bar % 2 === 1) addKick(buf, b0 + beatSec * 3.5, 0.65, 0.11)
    addSnare(buf, b0 + beatSec * 1.0, 0.75, rand)
    addSnare(buf, b0 + beatSec * 3.0, 0.78, rand)
    addSnare(buf, b0 + beatSec * 1.75, 0.38, rand)
    for (let e = 0; e < 8; e += 1) {
      addHiHat(buf, b0 + e * (beatSec * 0.5), e % 2 === 1 ? 0.34 : 0.2, 0.04, rand)
    }
  }
  for (let i = 0; i < buf.length; i += 1) {
    const t = i / SR
    const wobble = 0.5 + 0.5 * Math.sin(2 * Math.PI * (bpm / 60) * 1.5 * t)
    const raw =
      0.32 * Math.sin(2 * Math.PI * 55 * t) +
      0.24 * Math.sin(2 * Math.PI * 110 * t + 1.8 * Math.sin(2 * Math.PI * 112 * t)) +
      0.16 * Math.sin(2 * Math.PI * 1650 * t) +
      0.14 * Math.sin(2 * Math.PI * 1715 * t)
    buf[i] += 0.36 * wobble * Math.tanh(raw * 2.5)
  }
  return normalizeRms(buf, -18)
}

function buildHighTensionVocalRock(durationSec = 40, bpm = 124) {
  const buf = new Float32Array(Math.floor(durationSec * SR))
  const rand = createPrng(404)
  const beatSec = 60 / bpm
  const totalBeats = Math.floor(durationSec / beatSec)
  for (let b = 0; b < totalBeats; b += 1) {
    const t0 = b * beatSec
    if (b % 2 === 0) addKick(buf, t0, 0.52, 0.09)
    else addSnare(buf, t0, 0.72, rand)
    addHiHat(buf, t0, 0.32, 0.08, rand)
    addHiHat(buf, t0 + beatSec * 0.5, 0.28, 0.06, rand)
  }
  for (let i = 0; i < buf.length; i += 1) {
    const t = i / SR
    const strumEnv = 0.55 + 0.45 * Math.abs(Math.sin(Math.PI * (bpm / 60) * 2 * t))
    const vibrato = 5.5 * Math.sin(2 * Math.PI * 5.8 * t)
    const f0 = 330 + vibrato
    const guitar =
      0.35 * Math.sin(2 * Math.PI * 164.8 * t) +
      0.3 * Math.sin(2 * Math.PI * 246.9 * t) +
      0.28 * Math.sin(2 * Math.PI * 329.6 * t) +
      0.22 * Math.sin(2 * Math.PI * 336.0 * t)
    const vocal =
      0.25 * Math.sin(2 * Math.PI * f0 * t) +
      0.28 * Math.sin(2 * Math.PI * (f0 * 3) * t) +
      0.22 * Math.sin(2 * Math.PI * (f0 * 4) * t) +
      0.18 * Math.sin(2 * Math.PI * (f0 * 7) * t) +
      0.15 * Math.sin(2 * Math.PI * (f0 * 7 + 38) * t)
    buf[i] += 0.48 * strumEnv * Math.tanh((guitar + vocal) * 2.8)
  }
  return normalizeRms(buf, -18)
}

function buildLoudAmbientPad(durationSec = 40, bright = false) {
  const buf = new Float32Array(Math.floor(durationSec * SR))
  for (let i = 0; i < buf.length; i += 1) {
    const t = i / SR
    const slowSwell = 0.78 + 0.22 * Math.sin(2 * Math.PI * 0.07 * t)
    const pad =
      0.45 * Math.sin(2 * Math.PI * 130.81 * t) +
      0.32 * Math.sin(2 * Math.PI * 196.0 * t) +
      0.25 * Math.sin(2 * Math.PI * 261.63 * t) +
      0.18 * Math.sin(2 * Math.PI * 392.0 * t) +
      (bright
        ? 0.22 * Math.sin(2 * Math.PI * 3520 * t) + 0.18 * Math.sin(2 * Math.PI * 9800 * t)
        : 0.08 * Math.sin(2 * Math.PI * 523.25 * t))
    buf[i] = slowSwell * pad
  }
  return normalizeRms(buf, -12)
}

function buildLongDjIntroOutro(bpm = 126) {
  const durationSec = 96
  const buf = new Float32Array(Math.floor(durationSec * SR))
  const rand = createPrng(606)
  const beatSec = 60 / bpm
  const totalBeats = Math.floor(durationSec / beatSec)
  for (let b = 0; b < totalBeats; b += 1) {
    const t0 = b * beatSec
    const inIntro = t0 < 28
    const inOutro = t0 >= 68
    if (inIntro || inOutro) {
      addKick(buf, t0, 0.42, 0.1)
      if (b % 2 === 1) addHiHat(buf, t0 + beatSec * 0.5, 0.12, 0.03, rand)
    } else {
      addKick(buf, t0, 0.92, 0.15)
      if (b % 2 === 1) addSnare(buf, t0, 0.55, rand)
      addHiHat(buf, t0 + beatSec * 0.5, 0.44, 0.075, rand)
      for (let sub = 0; sub < 4; sub += 1) {
        addHiHat(buf, t0 + (sub * beatSec) / 4, 0.22, 0.03, rand)
      }
    }
  }
  for (let i = 0; i < buf.length; i += 1) {
    const t = i / SR
    if (t >= 28 && t < 68) {
      const beatPhase = (t % beatSec) / beatSec
      const sidechain = 0.3 + 0.7 * Math.min(1, beatPhase * 2)
      const synth =
        0.25 * Math.sin(2 * Math.PI * 65.4 * t) +
        0.22 * Math.sin(2 * Math.PI * 261.6 * t) +
        0.18 * Math.sin(2 * Math.PI * 265.0 * t) +
        0.16 * Math.sin(2 * Math.PI * 1046.5 * t)
      buf[i] += sidechain * Math.tanh(synth * 2.2) * 0.45
    }
  }
  return normalizeRms(buf, -18)
}

describe('pure cross-platform songEnergyScoring core & golden benchmarks', () => {
  it('produces a deterministic golden output from plain JSON-serializable feature vectors without typed arrays or Mel/Kick buffers', () => {
    const frameIntervalSec = 0.016
    const frameCount = 750 // 12.0s clip
    const bpm = 128
    const beatSec = 60 / bpm

    const plainFeatures: SongEnergyFeatureSequence = JSON.parse(
      JSON.stringify({
        durationSec: frameCount * frameIntervalSec,
        frameIntervalSec,
        frameCount,
        frameRms: Array.from({ length: frameCount }, (_, f) => {
          const phase = ((f * frameIntervalSec) % beatSec) / beatSec
          return Number((0.08 + 0.07 * Math.exp(-phase * 5)).toFixed(5))
        }),
        kWeightedRms: Array.from({ length: frameCount }, (_, f) => {
          const phase = ((f * frameIntervalSec) % beatSec) / beatSec
          return Number((0.065 + 0.055 * Math.exp(-phase * 4)).toFixed(5))
        }),
        spectralFullness: Array.from({ length: frameCount }, (_, f) =>
          Number((0.85 + 0.25 * Math.sin(f * 0.21)).toFixed(4))
        ),
        lowBandRatios: Array.from({ length: frameCount }, (_, f) => {
          const phase = ((f * frameIntervalSec) % beatSec) / beatSec
          return Number((phase < 0.24 ? 0.68 : 0.22).toFixed(4))
        }),
        presenceLevel: Array.from({ length: frameCount }, (_, f) =>
          Number((0.95 + 0.35 * Math.cos(f * 0.17)).toFixed(4))
        ),
        airLevel: Array.from({ length: frameCount }, (_, f) => {
          const phase = ((f * frameIntervalSec) % beatSec) / beatSec
          return Number((Math.abs(phase - 0.5) < 0.12 ? 1.45 : 0.35).toFixed(4))
        }),
        onsetFlux: Array.from({ length: frameCount }, (_, f) => {
          const phase = ((f * frameIntervalSec) % (beatSec / 2)) / (beatSec / 2)
          return Number((phase < 0.14 ? 0.34 : 0.02).toFixed(4))
        }),
        highBandFlux: Array.from({ length: frameCount }, (_, f) => {
          const phase = ((f * frameIntervalSec) % beatSec) / beatSec
          return Number((Math.abs(phase - 0.5) < 0.08 ? 0.42 : 0.015).toFixed(4))
        }),
        roughness: Array.from({ length: frameCount }, (_, f) =>
          Number((0.28 + 0.08 * Math.sin(f * 0.13)).toFixed(4))
        )
      })
    )
    const plainTimeline: SongEnergyBeatTimeline = JSON.parse(
      JSON.stringify({ bpm, firstBeatMs: 0 })
    )

    const jsonResult = scoreSongEnergyFeatures(plainFeatures, plainTimeline)
    expect(jsonResult).not.toBeNull()
    expect(jsonResult!.energyAlgorithmVersion).toBe(CURRENT_SONG_ENERGY_ALGORITHM_VERSION)
    expect(jsonResult!.energyAlgorithmVersion).toBe(19)
    expect(jsonResult!.analysis.model).toBe('psychoacoustic-beatgrid-v19')

    // TypedArray input must yield 1:1 identical JSON output for cross-platform parity
    const typedFeatures: SongEnergyFeatureSequence = {
      ...plainFeatures,
      frameRms: Float32Array.from(plainFeatures.frameRms),
      kWeightedRms: Float32Array.from(plainFeatures.kWeightedRms),
      spectralFullness: Float32Array.from(plainFeatures.spectralFullness),
      lowBandRatios: Float32Array.from(plainFeatures.lowBandRatios),
      presenceLevel: Float32Array.from(plainFeatures.presenceLevel),
      airLevel: Float32Array.from(plainFeatures.airLevel),
      onsetFlux: Float32Array.from(plainFeatures.onsetFlux),
      highBandFlux: Float32Array.from(plainFeatures.highBandFlux),
      roughness: Float32Array.from(plainFeatures.roughness)
    }
    // Plain number[] has exact decimal values whereas Float32Array rounds at 24-bit mantissa;
    // verify scores match within <= 1 point and plain JSON repeated calls are bit-for-bit identical
    const typedResult = scoreSongEnergyFeatures(typedFeatures, plainTimeline)
    expect(typedResult).not.toBeNull()
    expect(Math.abs(typedResult!.energyScore - jsonResult!.energyScore)).toBeLessThanOrEqual(1)
    expect(scoreSongEnergyFeatures(plainFeatures, plainTimeline)).toEqual(jsonResult)
    expect(JSON.parse(JSON.stringify(jsonResult))).toEqual(jsonResult)
    expect(
      scoreSongEnergyFeatures(plainFeatures, plainTimeline, { version: 18 })?.energyScore
    ).toBe(60)
    expect(jsonResult!.energyScore).toBe(61)
    expect(jsonResult!.analysis.peakScore).toBeGreaterThanOrEqual(
      jsonResult!.analysis.mainSectionScore ?? 0
    )
    expect(jsonResult!.analysis.mainSectionScore).toBeGreaterThanOrEqual(jsonResult!.energyScore)
    // A moderate 55-60 energy clip must NOT falsely saturate highEnergyCoverageScore to 95-100
    expect(jsonResult!.analysis.highEnergyCoverageScore).toBeLessThan(60)
  })

  it('recovers 8-16 kHz hi-hat/ride propulsion in Minimal/Hypnotic Techno compared to an 8 kHz band-limited control', () => {
    const full32k = scoreSongEnergyFeatures(extractFeatures(buildMinimalTechno(40, 130, true)), {
      bpm: 130,
      firstBeatMs: 0
    })!
    const noHighs = scoreSongEnergyFeatures(extractFeatures(buildMinimalTechno(40, 130, false)), {
      bpm: 130,
      firstBeatMs: 0
    })!

    expect(full32k.energyScore).toBeGreaterThanOrEqual(80)
    expect(full32k.analysis.grooveScore).toBeGreaterThanOrEqual(80)
    expect(full32k.analysis.dancefloorScore).toBeGreaterThanOrEqual(85)
    expect(full32k.analysis.rhythmicScore).toBeLessThanOrEqual(96)
    expect(full32k.analysis.highEnergyCoverageScore).toBe(100)
    expect(full32k.analysis.peakScore).toBeGreaterThanOrEqual(
      full32k.analysis.mainSectionScore ?? 0
    )
    expect(full32k.analysis.mainSectionScore).toBeGreaterThanOrEqual(full32k.energyScore)
    expect(full32k.energyScore - noHighs.energyScore).toBeGreaterThanOrEqual(20)
  })

  it('captures structural drop/breakdown contrast on Peak-Time Drop and sparse non-4/4 groove on Breakbeat/Dubstep', () => {
    const features = extractFeatures(buildPeakTimeDrop(48, 128))
    const timeline = { bpm: 128, firstBeatMs: 0 }
    const previous = scoreSongEnergyFeatures(features, timeline, { version: 18 })!
    let impact = 0
    let sum = 0
    const peakDrop = scoreSongEnergyFeatures(features, timeline, {
      onScoreContributions(parts) {
        impact = parts.impact ?? 0
        sum = Object.values(parts).reduce((total, value) => total + value, 0)
      }
    })!
    expect(Math.round(sum)).toBe(peakDrop.energyScore)
    expect(impact).toBeGreaterThan(0)
    expect(peakDrop.analysis.drivingScore).toBeLessThan(previous.analysis.drivingScore!)
    expect(peakDrop.analysis.dropCount).toBe(1)
    expect(peakDrop.analysis.breakdownCount).toBe(1)
    expect(peakDrop.energyScore).toBeGreaterThanOrEqual(76)
    expect(peakDrop.analysis.dropScore).toBeGreaterThanOrEqual(80)
    expect(peakDrop.analysis.breakdownScore).toBeGreaterThanOrEqual(80)
    expect(peakDrop.analysis.mainSectionScore).toBeGreaterThanOrEqual(peakDrop.energyScore)
    expect(peakDrop.analysis.peakScore).toBeGreaterThanOrEqual(
      peakDrop.analysis.mainSectionScore ?? 0
    )
    // Track with intro + breakdown + drop + outro must report realistic mid-range high-energy coverage (not 97-100)
    expect(peakDrop.analysis.highEnergyCoverageScore).toBeGreaterThanOrEqual(35)
    expect(peakDrop.analysis.highEnergyCoverageScore).toBeLessThanOrEqual(75)

    const breakbeat = scoreSongEnergyFeatures(extractFeatures(buildBreakbeatSparseKick(40, 140)), {
      bpm: 140,
      firstBeatMs: 0
    })!
    expect(breakbeat.energyScore).toBeGreaterThanOrEqual(70)
    expect(breakbeat.analysis.grooveScore).toBeGreaterThanOrEqual(80)
    expect(breakbeat.analysis.highEnergyCoverageScore).toBeGreaterThanOrEqual(80)
  })

  it('keeps quiet and silent internal phrases on the timeline without rewarding gain recovery', () => {
    const audio = buildMinimalTechno(64, 120)
    const timeline = { bpm: 120, firstBeatMs: 0 }
    const steady = scoreSongEnergyFeatures(extractFeatures(audio), timeline)!
    for (const gain of [0.5, 0]) {
      const clip = audio.slice()
      for (let i = 24 * SR; i < 40 * SR; i++) clip[i] *= gain
      let impact: number | undefined
      const dip = scoreSongEnergyFeatures(extractFeatures(clip), timeline, {
        onScoreContributions(parts) {
          impact = parts.impact
        }
      })!
      if (gain > 0) expect(impact).toBe(0)
      expect(dip.analysis.energyCurve).toHaveLength(8)
      expect(dip.analysis.highEnergyCoverageScore).toBeLessThan(75)
      expect(dip.analysis.drivingScore).toBeLessThan(steady.analysis.drivingScore! - 10)
      expect(dip.analysis.dropCount).toBe(1)
      expect(dip.analysis.breakdownCount).toBe(1)
      expect(dip.energyScore).toBeLessThan(steady.energyScore)
    }
  })

  it('separates High-Tension Vocal/Rock from high-loudness static Ambient/Pad without false Ambient inflation', () => {
    const vocalRock = scoreSongEnergyFeatures(extractFeatures(buildHighTensionVocalRock(40, 124)), {
      bpm: 124,
      firstBeatMs: 0
    })!
    const warmAmbient = scoreSongEnergyFeatures(extractFeatures(buildLoudAmbientPad(40, false)), {
      bpm: 90,
      firstBeatMs: 0
    })!
    const brightAmbient = scoreSongEnergyFeatures(extractFeatures(buildLoudAmbientPad(40, true)), {
      bpm: 120,
      firstBeatMs: 0
    })!

    expect(vocalRock.energyScore).toBeGreaterThanOrEqual(68)
    expect(vocalRock.analysis.highEnergyCoverageScore).toBeGreaterThanOrEqual(80)
    expect(warmAmbient.energyScore).toBeLessThanOrEqual(22)
    expect(warmAmbient.analysis.highEnergyCoverageScore).toBe(0)
    expect(warmAmbient.analysis.dropScore).toBe(0)
    expect(warmAmbient.analysis.breakdownScore).toBe(0)
    expect(brightAmbient.energyScore).toBeLessThanOrEqual(22)
    expect(brightAmbient.analysis.highEnergyCoverageScore).toBe(0)
    expect(brightAmbient.analysis.dropScore).toBe(0)
    expect(brightAmbient.analysis.breakdownScore).toBe(0)
    expect(vocalRock.analysis.confidence).toBeGreaterThan(brightAmbient.analysis.confidence)
    expect(vocalRock.energyScore - brightAmbient.energyScore).toBeGreaterThanOrEqual(45)
  })

  it('resists long DJ intro/outro dilution and scores short high-energy clips consistently with lowered confidence', () => {
    const extendedMix = scoreSongEnergyFeatures(extractFeatures(buildLongDjIntroOutro(126)), {
      bpm: 126,
      firstBeatMs: 0
    })!
    expect(extendedMix.energyScore).toBeGreaterThanOrEqual(64)
    expect(extendedMix.analysis.mainSectionScore).toBeGreaterThanOrEqual(72)
    // 40s high-energy body inside a 96s Extended Mix (~42% active peak span) must report ~35-60% coverage, not 95-100%
    expect(extendedMix.analysis.highEnergyCoverageScore).toBeGreaterThanOrEqual(35)
    expect(extendedMix.analysis.highEnergyCoverageScore).toBeLessThanOrEqual(60)
    expect(extendedMix.analysis.dropScore).toBeGreaterThanOrEqual(80)
    expect(extendedMix.analysis.breakdownScore).toBeGreaterThanOrEqual(80)
    expect(extendedMix.analysis.energyCurve?.[0]?.role).toBe('intro')
    expect(extendedMix.analysis.energyCurve?.at(-1)?.role).toBe('outro')

    const parentDrop = buildPeakTimeDrop(48, 128)
    const shortDropClip = parentDrop.slice(Math.floor(25 * SR), Math.floor(33.4 * SR))
    const shortHigh = scoreSongEnergyFeatures(extractFeatures(shortDropClip), {
      bpm: 128,
      firstBeatMs: 0
    })!
    const shortAmbient = scoreSongEnergyFeatures(extractFeatures(buildLoudAmbientPad(8.4, false)), {
      bpm: 90,
      firstBeatMs: 0
    })!

    expect(shortHigh.energyScore).toBeGreaterThanOrEqual(68)
    expect(shortHigh.analysis.confidence).toBeLessThanOrEqual(62)
    expect(shortHigh.analysis.confidence).toBeLessThan(extendedMix.analysis.confidence - 15)
    expect(extendedMix.analysis.confidence).toBeLessThan(97)
    expect(shortAmbient.energyScore).toBeLessThanOrEqual(20)
    expect(shortHigh.energyScore - shortAmbient.energyScore).toBeGreaterThanOrEqual(50)

    // Long mostly-silent track with only one 3s loud burst must NOT get short-clip denominator boost
    // and must carry low confidence due to sparse active coverage
    const isolatedBurst = new Float32Array(Math.floor(45 * SR))
    isolatedBurst.set(shortDropClip.slice(0, Math.floor(3 * SR)), Math.floor(15 * SR))
    const burstResult = scoreSongEnergyFeatures(
      extractSongEnergyFeatureSequence({
        normalizedSamples: isolatedBurst,
        rawSamples: isolatedBurst,
        sampleRate: SR
      }),
      { bpm: 128, firstBeatMs: 0 }
    )!
    expect(shortHigh.energyScore - burstResult.energyScore).toBeGreaterThanOrEqual(14)
    expect(burstResult.analysis.confidence).toBeLessThanOrEqual(50)

    // Full-length track (~180s) must never saturate to fake 100 confidence, and a misaligned beat grid
    // must report lower confidence than an aligned beat grid on the same audio
    const fullLengthTechno = buildMinimalTechno(180, 130, true)
    const fullFeatures = extractFeatures(fullLengthTechno)
    const alignedFull = scoreSongEnergyFeatures(fullFeatures, { bpm: 130, firstBeatMs: 0 })!
    const misalignedFull = scoreSongEnergyFeatures(fullFeatures, { bpm: 117, firstBeatMs: 180 })!
    expect(alignedFull.analysis.confidence).toBeGreaterThanOrEqual(80)
    expect(alignedFull.analysis.confidence).toBeLessThanOrEqual(96)
    expect(
      alignedFull.analysis.confidence - misalignedFull.analysis.confidence
    ).toBeGreaterThanOrEqual(8)
  })

  it('retires v17 while preserving v16, v18 and current caches, and rejects invalid frameIntervalSec', () => {
    expect(isRetiredSongEnergyVersion(17)).toBe(true)
    expect(isRetiredSongEnergyVersion(16)).toBe(false)
    expect(isRetiredSongEnergyVersion(CURRENT_SONG_ENERGY_ALGORITHM_VERSION)).toBe(false)

    expect(hasUsableSongEnergyAnalysis({ energyScore: 78, energyAlgorithmVersion: 17 })).toBe(false)
    expect(
      hasRequiredSongEnergyAnalysis({
        energyScore: 78,
        energyAlgorithmVersion: 17
      })
    ).toBe(false)
    expect(
      getSongEnergyAnalysisScore(
        {
          version: 17,
          model: 'psychoacoustic-beatgrid-v17',
          sustainedScore: 78,
          averageScore: 78,
          medianScore: 78,
          peakScore: 80,
          rangeScore: 20,
          confidence: 100,
          patchCount: 40,
          highEnergyCoverageScore: 100
        },
        'confidence'
      )
    ).toBeUndefined()

    expect(hasUsableSongEnergyAnalysis({ energyScore: 74, energyAlgorithmVersion: 16 })).toBe(true)
    expect(hasUsableSongEnergyAnalysis({ energyScore: 74, energyAlgorithmVersion: 18 })).toBe(true)
    expect(
      hasUsableSongEnergyAnalysis({
        energyScore: 74,
        energyAlgorithmVersion: CURRENT_SONG_ENERGY_ALGORITHM_VERSION
      })
    ).toBe(true)

    const malformed: SongEnergyFeatureSequence = {
      durationSec: 12,
      frameIntervalSec: 0,
      frameCount: 100,
      frameRms: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
      kWeightedRms: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
      spectralFullness: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
      lowBandRatios: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3],
      presenceLevel: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
      airLevel: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3],
      onsetFlux: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
      highBandFlux: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
      roughness: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]
    }
    expect(scoreSongEnergyFeatures(malformed, { bpm: 128, firstBeatMs: 0 })).toBeNull()
  })
})
