// Run: pnpm exec vitest run src/shared/audioQualityDetection.spec.ts
import { describe, expect, it } from 'vitest'
import {
  analyzeAverageSpectrum,
  buildAudioQualityDetectionResult,
  estimateEffectiveBitDepth,
  evaluateAudioQualityChecks,
  normalizeAudioQualityMeta
} from './audioQualityDetection'

const synthToneBank = (opts: {
  sampleRate: number
  seconds: number
  maxHz: number
  toneCount?: number
}): Float32Array => {
  const { sampleRate, seconds, maxHz } = opts
  const toneCount = opts.toneCount ?? 24
  const length = Math.floor(sampleRate * seconds)
  const out = new Float32Array(length)
  for (let t = 0; t < toneCount; t += 1) {
    const freq = ((t + 1) / (toneCount + 1)) * maxHz
    const amp = 0.15 / (1 + t * 0.04)
    for (let i = 0; i < length; i += 1) {
      out[i] += amp * Math.sin((2 * Math.PI * freq * i) / sampleRate)
    }
  }
  // 轻微噪声，避免全零高段
  for (let i = 0; i < length; i += 1) {
    out[i] += (Math.random() - 0.5) * 1e-5
  }
  return out
}

describe('analyzeAverageSpectrum', () => {
  it('finds a sharp low cutoff on band-limited synthetic audio', () => {
    const sampleRate = 44100
    const samples = synthToneBank({ sampleRate, seconds: 3, maxHz: 12000 })
    const { evidence } = analyzeAverageSpectrum({ samples, sampleRate, minDropDb: 18 })
    expect(evidence.cutoffHz).not.toBeNull()
    expect(evidence.cutoffHz!).toBeGreaterThan(9000)
    expect(evidence.cutoffHz!).toBeLessThan(16000)
    expect(evidence.bandwidthRatio!).toBeLessThan(0.7)
  })

  it('keeps near-nyquist content without inventing a hard fake cutoff', () => {
    const sampleRate = 44100
    const samples = synthToneBank({ sampleRate, seconds: 3, maxHz: 20000 })
    const { evidence } = analyzeAverageSpectrum({ samples, sampleRate })
    if (evidence.cutoffHz !== null) {
      expect(evidence.bandwidthRatio!).toBeGreaterThan(0.75)
    }
  })
})

describe('estimateEffectiveBitDepth', () => {
  it('sees 16-bit content padded into 24-bit words', () => {
    const count = 8000
    const samples = new Int32Array(count)
    for (let i = 0; i < count; i += 1) {
      // ffmpeg s32 左对齐：24bit 容器里的 16bit 内容 ≈ sample16 << 16
      const value16 = ((i * 37) % 60000) - 30000
      samples[i] = value16 << 16
    }
    const result = estimateEffectiveBitDepth(samples, 24)
    expect(result.effectiveBits).toBeLessThanOrEqual(16.5)
  })

  it('keeps higher effective depth for busy 24-bit-like noise', () => {
    const count = 8000
    const samples = new Int32Array(count)
    for (let i = 0; i < count; i += 1) {
      const value24 = ((i * 7919) % 0xffffff) - 0x800000
      samples[i] = value24 << 8
    }
    const result = estimateEffectiveBitDepth(samples, 24)
    expect(result.effectiveBits).toBeGreaterThan(18)
  })
})

describe('evaluateAudioQualityChecks', () => {
  it('flags sharp cutoff inside a lossless wrapper as fake lossless', () => {
    const meta = normalizeAudioQualityMeta({
      filePath: '/tmp/song.flac',
      sampleRate: 44100,
      bitsPerSample: 16,
      lossless: true
    })
    const checks = evaluateAudioQualityChecks({
      meta,
      evidence: {
        cutoffHz: 16000,
        cutoffDropDb: 28,
        cutoffSharpnessDbPerOctave: 80,
        bandwidthRatio: 16000 / 22050,
        nyquistHz: 22050,
        floorDb: -90,
        sfb21Notch: true
      },
      effectiveBits: 16
    })
    const fakeLossless = checks.find((item) => item.kind === 'fakeLossless')
    expect(fakeLossless?.verdict).toBe('fail')
  })

  it('marks gentle natural rolloff as inconclusive instead of hard fail', () => {
    const meta = normalizeAudioQualityMeta({
      filePath: '/tmp/song.flac',
      sampleRate: 44100,
      bitsPerSample: 16,
      lossless: true
    })
    const checks = evaluateAudioQualityChecks({
      meta,
      evidence: {
        cutoffHz: 15000,
        cutoffDropDb: 22,
        cutoffSharpnessDbPerOctave: 22,
        bandwidthRatio: 15000 / 22050,
        nyquistHz: 22050,
        floorDb: -90,
        sfb21Notch: false
      },
      effectiveBits: 16
    })
    const fakeLossless = checks.find((item) => item.kind === 'fakeLossless')
    expect(fakeLossless?.verdict).toBe('inconclusive')
  })

  it('only hard-fails high-bitrate claims when cutoff is clearly low and sharp', () => {
    const meta = normalizeAudioQualityMeta({
      filePath: '/tmp/song.mp3',
      sampleRate: 44100,
      bitrate: 320000,
      lossless: false
    })
    const fail = evaluateAudioQualityChecks({
      meta,
      evidence: {
        cutoffHz: 15500,
        cutoffDropDb: 30,
        cutoffSharpnessDbPerOctave: 90,
        bandwidthRatio: 15500 / 22050,
        nyquistHz: 22050,
        floorDb: -90,
        sfb21Notch: true
      },
      effectiveBits: null
    }).find((item) => item.kind === 'fakeHighBitrate')
    expect(fail?.verdict).toBe('fail')

    const soft = evaluateAudioQualityChecks({
      meta,
      evidence: {
        cutoffHz: 19500,
        cutoffDropDb: 18,
        cutoffSharpnessDbPerOctave: 40,
        bandwidthRatio: 19500 / 22050,
        nyquistHz: 22050,
        floorDb: -90,
        sfb21Notch: false
      },
      effectiveBits: null
    }).find((item) => item.kind === 'fakeHighBitrate')
    expect(soft?.verdict).not.toBe('fail')
  })

  it('detects cd-like content inside a 96 kHz file as fake hi-res', () => {
    const meta = normalizeAudioQualityMeta({
      filePath: '/tmp/song.flac',
      sampleRate: 96000,
      bitsPerSample: 24,
      lossless: true
    })
    const check = evaluateAudioQualityChecks({
      meta,
      evidence: {
        cutoffHz: 22000,
        cutoffDropDb: 35,
        cutoffSharpnessDbPerOctave: 70,
        bandwidthRatio: 22000 / 48000,
        nyquistHz: 48000,
        floorDb: -90,
        sfb21Notch: false
      },
      effectiveBits: 24
    }).find((item) => item.kind === 'fakeHiRes')
    expect(check?.verdict).toBe('fail')
  })
})

describe('buildAudioQualityDetectionResult', () => {
  it('returns plot points and overall summary for a synthetic fake-flac-like clip', () => {
    const sampleRate = 44100
    const samples = synthToneBank({ sampleRate, seconds: 2.5, maxHz: 13000 })
    const result = buildAudioQualityDetectionResult({
      filePath: '/library/fake.flac',
      meta: normalizeAudioQualityMeta({
        filePath: '/library/fake.flac',
        sampleRate,
        bitsPerSample: 16,
        lossless: true,
        durationSec: 2.5
      }),
      samples
    })
    expect(result.spectrum.length).toBeGreaterThan(32)
    expect(result.checks).toHaveLength(4)
    expect(['suspicious', 'inconclusive', 'looksOk']).toContain(result.overall)
  })
})
