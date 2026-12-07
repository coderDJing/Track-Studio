import { createRealInputFft } from './realInputFft'
import {
  audioFormatFromPath,
  isLosslessAudioFormat,
  lossyByFormatHint
} from './audioConversionQuality'
import type { SupportedAudioFormat } from './audioFormats'

export type AudioQualityCheckKind = 'fakeLossless' | 'fakeHighBitrate' | 'fakeHiRes' | 'fake24Bit'

/** pass=看起来正常 fail=可疑 inconclusive=不好判断 notApplicable=此项不适用 */
export type AudioQualityVerdict = 'pass' | 'fail' | 'inconclusive' | 'notApplicable'

export type AudioQualityMessageCode =
  | 'losslessLooksOk'
  | 'losslessLikelyTranscode'
  | 'losslessHardToTell'
  | 'lossyLooksOk'
  | 'lossyLikelyLowerRate'
  | 'lossyHardToTell'
  | 'hiResLooksOk'
  | 'hiResLikelyUpsampled'
  | 'hiResHardToTell'
  | 'hiResNotApplicable'
  | 'bitDepthLooksOk'
  | 'bitDepthLikelyPadded'
  | 'bitDepthHardToTell'
  | 'bitDepthNotApplicable'
  | 'containerNotLossless'
  | 'containerNotLossy'

export type AudioQualityCheckResult = {
  kind: AudioQualityCheckKind
  verdict: AudioQualityVerdict
  messageCode: AudioQualityMessageCode
  /** 给人看的补充数字，单位已写进文案参数 */
  params?: Record<string, string | number>
}

export type AudioQualitySpectrumPoint = {
  /** 归一化到 0..1，便于画图 */
  x: number
  /** dBFS，约 -120..0 */
  db: number
}

export type AudioQualityFileMeta = {
  sampleRate: number
  channels: number
  bitsPerSample: number | null
  bitrateKbps: number | null
  durationSec: number | null
  codec: string | null
  containerLossless: boolean | null
  format: SupportedAudioFormat | null
}

export type AudioQualitySpectralEvidence = {
  cutoffHz: number | null
  cutoffDropDb: number | null
  cutoffSharpnessDbPerOctave: number | null
  bandwidthRatio: number | null
  nyquistHz: number
  floorDb: number
  sfb21Notch: boolean
}

export type AudioQualityDetectionResult = {
  filePath: string
  meta: AudioQualityFileMeta
  evidence: AudioQualitySpectralEvidence
  spectrum: AudioQualitySpectrumPoint[]
  cutoffHz: number | null
  checks: AudioQualityCheckResult[]
  /** 总览：有任一 fail → suspicious；否则若有 inconclusive → inconclusive；否则 looksOk */
  overall: 'suspicious' | 'inconclusive' | 'looksOk'
}

export type BuildSpectrumInput = {
  samples: Float32Array
  sampleRate: number
  frameSize?: number
  hop?: number
  floorDb?: number
  minDropDb?: number
  /** 画图点数上限 */
  plotBins?: number
}

const DEFAULT_FRAME = 4096
const DEFAULT_FLOOR_DB = -90
const DEFAULT_MIN_DROP = 20

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const toKbps = (bitrate: unknown): number | null => {
  const num = typeof bitrate === 'number' ? bitrate : Number(bitrate)
  if (!Number.isFinite(num) || num <= 0) return null
  return num >= 1000 ? Math.round(num / 1000) : Math.round(num)
}

export const normalizeAudioQualityMeta = (input: {
  filePath: string
  sampleRate?: number | null
  channels?: number | null
  bitsPerSample?: number | null
  bitrate?: number | null
  durationSec?: number | null
  codec?: string | null
  lossless?: boolean | null
}): AudioQualityFileMeta => {
  const format = audioFormatFromPath(input.filePath)
  const codec =
    String(input.codec || '')
      .trim()
      .toLowerCase() || null
  let containerLossless: boolean | null =
    typeof input.lossless === 'boolean' ? input.lossless : null
  if (containerLossless === null && codec) {
    if (/(alac|flac|pcm|ape|wavpack|tak|tta|mlp|truehd)/.test(codec)) containerLossless = true
    else if (/(mp3|aac|vorbis|opus|wma|ac-?3|dts|e-?ac-?3)/.test(codec)) containerLossless = false
  }
  if (containerLossless === null) {
    const hint = lossyByFormatHint(format)
    if (hint === true) containerLossless = false
    else if (hint === false) containerLossless = true
  }
  return {
    sampleRate: Math.max(1, Math.floor(Number(input.sampleRate) || 44100)),
    channels: Math.max(1, Math.floor(Number(input.channels) || 2)),
    bitsPerSample:
      typeof input.bitsPerSample === 'number' && Number.isFinite(input.bitsPerSample)
        ? Math.round(input.bitsPerSample)
        : null,
    bitrateKbps: toKbps(input.bitrate),
    durationSec:
      typeof input.durationSec === 'number' && Number.isFinite(input.durationSec)
        ? Math.max(0, input.durationSec)
        : null,
    codec,
    containerLossless,
    format
  }
}

const buildHann = (size: number): Float64Array =>
  Float64Array.from({ length: size }, (_, index) =>
    size <= 1 ? 1 : 0.5 * (1 - Math.cos((2 * Math.PI * index) / (size - 1)))
  )

const smoothSpectrum = (db: Float64Array, windowBins: number): Float64Array => {
  const radius = Math.max(1, Math.floor(windowBins / 2))
  const out = new Float64Array(db.length)
  for (let i = 0; i < db.length; i += 1) {
    let sum = 0
    let count = 0
    const start = Math.max(0, i - radius)
    const end = Math.min(db.length - 1, i + radius)
    for (let j = start; j <= end; j += 1) {
      sum += db[j]
      count += 1
    }
    out[i] = sum / Math.max(1, count)
  }
  return out
}

/**
 * Welch 长时平均谱 + 切断频率 / 陡度估计。
 * 公开方法：持续跌落（不是瞬时凹口）才算切断；陡峭的编码器低通 vs 自然滚降分开看。
 */
export const analyzeAverageSpectrum = (
  input: BuildSpectrumInput
): {
  evidence: AudioQualitySpectralEvidence
  spectrumDb: Float64Array
  freqsHz: Float64Array
  plot: AudioQualitySpectrumPoint[]
} => {
  const sampleRate = Math.max(1, Math.floor(input.sampleRate || 44100))
  const frameSize = Math.max(256, Math.floor(input.frameSize || DEFAULT_FRAME))
  const hop = Math.max(64, Math.floor(input.hop || frameSize / 2))
  const floorDb = input.floorDb ?? DEFAULT_FLOOR_DB
  const minDropDb = input.minDropDb ?? DEFAULT_MIN_DROP
  const plotBins = Math.max(64, Math.floor(input.plotBins || 512))
  const nyquistHz = sampleRate / 2
  const binCount = Math.floor(frameSize / 2) + 1
  const samples = input.samples
  if (!samples?.length || samples.length < frameSize) {
    const empty = new Float64Array(binCount)
    empty.fill(floorDb)
    return {
      evidence: {
        cutoffHz: null,
        cutoffDropDb: null,
        cutoffSharpnessDbPerOctave: null,
        bandwidthRatio: null,
        nyquistHz,
        floorDb,
        sfb21Notch: false
      },
      spectrumDb: empty,
      freqsHz: Float64Array.from({ length: binCount }, (_, i) => (i * sampleRate) / frameSize),
      plot: []
    }
  }

  const transform = createRealInputFft(frameSize)
  const hann = buildHann(frameSize)
  const real = new Float64Array(frameSize)
  const imag = new Float64Array(frameSize)
  const powerSum = new Float64Array(binCount)
  let frames = 0
  const lastStart = samples.length - frameSize
  for (let start = 0; start <= lastStart; start += hop) {
    for (let i = 0; i < frameSize; i += 1) {
      const value = samples[start + i]
      real[i] = (Number.isFinite(value) ? value : 0) * hann[i]
    }
    imag.fill(0)
    transform(real, imag)
    for (let bin = 0; bin < binCount; bin += 1) {
      powerSum[bin] += real[bin] * real[bin] + imag[bin] * imag[bin]
    }
    frames += 1
  }

  const spectrumDb = new Float64Array(binCount)
  const freqsHz = new Float64Array(binCount)
  const eps = 1e-20
  for (let bin = 0; bin < binCount; bin += 1) {
    const meanPower = powerSum[bin] / Math.max(1, frames)
    spectrumDb[bin] = 10 * Math.log10(meanPower + eps)
    freqsHz[bin] = (bin * sampleRate) / frameSize
  }

  // 相对峰值归一，再压到 floor
  let peak = -1e9
  for (let bin = 1; bin < binCount; bin += 1) peak = Math.max(peak, spectrumDb[bin])
  for (let bin = 0; bin < binCount; bin += 1) {
    spectrumDb[bin] = clamp(spectrumDb[bin] - peak, floorDb, 0)
  }

  const smoothWindow = Math.max(3, Math.round(sampleRate / 100 / (sampleRate / frameSize)))
  const smoothed = smoothSpectrum(spectrumDb, smoothWindow)

  const hzToBin = (hz: number) => clamp(Math.round((hz * frameSize) / sampleRate), 1, binCount - 1)
  const refOffsetBins = Math.max(2, hzToBin(2000) - hzToBin(0))

  let cutoffBin: number | null = null
  let cutoffDropDb: number | null = null
  for (let bin = binCount - 2; bin > refOffsetBins + 2; bin -= 1) {
    const refBin = bin - refOffsetBins
    const drop = smoothed[refBin] - smoothed[bin]
    const nearFloor = smoothed[bin] <= floorDb + 8
    const staysDown = (() => {
      let ok = 0
      let total = 0
      for (let j = bin; j < binCount; j += 1) {
        total += 1
        if (smoothed[j] <= smoothed[bin] + 6) ok += 1
      }
      return total > 0 && ok / total >= 0.85
    })()
    if (drop >= minDropDb && nearFloor && staysDown) {
      cutoffBin = bin
      cutoffDropDb = drop
      break
    }
  }

  let cutoffSharpnessDbPerOctave: number | null = null
  if (cutoffBin !== null) {
    const low = Math.max(1, cutoffBin - Math.max(2, Math.floor(refOffsetBins / 2)))
    const high = Math.min(binCount - 1, cutoffBin + Math.max(2, Math.floor(refOffsetBins / 4)))
    const fLow = Math.max(1, freqsHz[low])
    const fHigh = Math.max(fLow * 1.01, freqsHz[high])
    const octaves = Math.log2(fHigh / fLow)
    if (octaves > 0.05) {
      cutoffSharpnessDbPerOctave = (smoothed[low] - smoothed[high]) / octaves
    }
  }

  // ~16 kHz 一带相对两侧明显更低：常见于部分 MP3 的 scalefactor 饿死痕迹
  const sfbCenter = hzToBin(16000)
  const sfbLeft = hzToBin(14500)
  const sfbRight = hzToBin(17500)
  const sfb21Notch =
    sampleRate >= 32000 &&
    smoothed[sfbCenter] < smoothed[sfbLeft] - 8 &&
    smoothed[sfbCenter] < smoothed[sfbRight] - 6 &&
    freqsHz[sfbCenter] < nyquistHz - 500

  const cutoffHz = cutoffBin === null ? null : freqsHz[cutoffBin]
  const bandwidthRatio = cutoffHz === null ? null : cutoffHz / nyquistHz

  const plot: AudioQualitySpectrumPoint[] = []
  const step = Math.max(1, Math.floor((binCount - 1) / plotBins))
  for (let bin = 0; bin < binCount; bin += step) {
    plot.push({
      x: freqsHz[bin] / nyquistHz,
      db: smoothed[bin]
    })
  }
  if (plot.length && plot[plot.length - 1].x < 0.999) {
    plot.push({ x: 1, db: smoothed[binCount - 1] })
  }

  return {
    evidence: {
      cutoffHz,
      cutoffDropDb,
      cutoffSharpnessDbPerOctave,
      bandwidthRatio,
      nyquistHz,
      floorDb,
      sfb21Notch
    },
    spectrumDb: smoothed,
    freqsHz,
    plot
  }
}

/** 从整型 PCM 估计有效位深：看尾随零比特的中位数。 */
export const estimateEffectiveBitDepth = (
  intSamples: Int32Array,
  declaredBits: number | null
): { effectiveBits: number; trailingZeroMedian: number } => {
  const bits = declaredBits && declaredBits > 0 ? declaredBits : 24
  const shift = Math.max(0, 32 - bits)
  const counts: number[] = []
  const stride = Math.max(1, Math.floor(intSamples.length / 20000))
  for (let i = 0; i < intSamples.length; i += stride) {
    let value = intSamples[i] >> shift
    if (value === 0) continue
    // 统一成无符号看尾随零
    let abs = value < 0 ? -value : value
    let zeros = 0
    while (zeros < bits - 1 && (abs & 1) === 0) {
      abs >>= 1
      zeros += 1
    }
    counts.push(zeros)
  }
  if (!counts.length) {
    return { effectiveBits: 0, trailingZeroMedian: bits }
  }
  counts.sort((a, b) => a - b)
  const median = counts[Math.floor(counts.length / 2)]
  return {
    effectiveBits: Math.max(1, bits - median),
    trailingZeroMedian: median
  }
}

const isSharpCutoff = (sharpness: number | null | undefined) =>
  typeof sharpness === 'number' && sharpness >= 55

const isMildCutoff = (sharpness: number | null | undefined) =>
  typeof sharpness === 'number' && sharpness > 0 && sharpness < 35

export const evaluateAudioQualityChecks = (input: {
  meta: AudioQualityFileMeta
  evidence: AudioQualitySpectralEvidence
  effectiveBits: number | null
}): AudioQualityCheckResult[] => {
  const { meta, evidence } = input
  const checks: AudioQualityCheckResult[] = []
  const cutoff = evidence.cutoffHz
  const ratio = evidence.bandwidthRatio
  const sharp = evidence.cutoffSharpnessDbPerOctave
  const nyquist = evidence.nyquistHz

  const claimsLossless =
    meta.containerLossless === true ||
    (meta.containerLossless === null && !!meta.format && isLosslessAudioFormat(meta.format))

  const claimsLossy =
    meta.containerLossless === false ||
    (meta.containerLossless === null && lossyByFormatHint(meta.format) === true)

  // 1) 假无损：有损转码塞进无损壳
  if (!claimsLossless) {
    checks.push({
      kind: 'fakeLossless',
      verdict: 'notApplicable',
      messageCode: 'containerNotLossless'
    })
  } else if (cutoff === null || ratio === null) {
    checks.push({
      kind: 'fakeLossless',
      verdict: 'pass',
      messageCode: 'losslessLooksOk'
    })
  } else if (ratio >= 0.92) {
    checks.push({
      kind: 'fakeLossless',
      verdict: 'pass',
      messageCode: 'losslessLooksOk',
      params: { cutoffHz: Math.round(cutoff) }
    })
  } else if (isSharpCutoff(sharp) && ratio <= 0.85) {
    checks.push({
      kind: 'fakeLossless',
      verdict: 'fail',
      messageCode: 'losslessLikelyTranscode',
      params: {
        cutoffHz: Math.round(cutoff),
        sharpness: Math.round(sharp || 0)
      }
    })
  } else {
    checks.push({
      kind: 'fakeLossless',
      verdict: 'inconclusive',
      messageCode: 'losslessHardToTell',
      params: { cutoffHz: Math.round(cutoff) }
    })
  }

  // 2) 假高码率：有损文件标得很高，频谱却像低码率
  if (!claimsLossy) {
    checks.push({
      kind: 'fakeHighBitrate',
      verdict: 'notApplicable',
      messageCode: 'containerNotLossy'
    })
  } else {
    const claimed = meta.bitrateKbps
    const highClaim = claimed !== null && claimed >= 256
    if (!highClaim) {
      checks.push({
        kind: 'fakeHighBitrate',
        verdict: 'pass',
        messageCode: 'lossyLooksOk',
        params: claimed !== null ? { bitrateKbps: claimed } : undefined
      })
    } else if (cutoff === null) {
      // 高码率本来就经常看不出切断
      checks.push({
        kind: 'fakeHighBitrate',
        verdict: 'inconclusive',
        messageCode: 'lossyHardToTell',
        params: { bitrateKbps: claimed }
      })
    } else if (isSharpCutoff(sharp) && cutoff <= 16500) {
      checks.push({
        kind: 'fakeHighBitrate',
        verdict: 'fail',
        messageCode: 'lossyLikelyLowerRate',
        params: {
          bitrateKbps: claimed,
          cutoffHz: Math.round(cutoff)
        }
      })
    } else if (cutoff >= 19000 || (ratio !== null && ratio >= 0.9)) {
      checks.push({
        kind: 'fakeHighBitrate',
        verdict: 'pass',
        messageCode: 'lossyLooksOk',
        params: { bitrateKbps: claimed, cutoffHz: Math.round(cutoff) }
      })
    } else {
      checks.push({
        kind: 'fakeHighBitrate',
        verdict: 'inconclusive',
        messageCode: 'lossyHardToTell',
        params: { bitrateKbps: claimed, cutoffHz: Math.round(cutoff) }
      })
    }
  }

  // 3) 假高解析：高采样率壳里其实是 44.1/48 内容
  if (meta.sampleRate < 88200) {
    checks.push({
      kind: 'fakeHiRes',
      verdict: 'notApplicable',
      messageCode: 'hiResNotApplicable',
      params: { sampleRate: meta.sampleRate }
    })
  } else if (cutoff === null) {
    checks.push({
      kind: 'fakeHiRes',
      verdict: 'inconclusive',
      messageCode: 'hiResHardToTell',
      params: { sampleRate: meta.sampleRate }
    })
  } else {
    // 真高解析通常能用到远高于 24 kHz 的能量；若内容死在 ~22–24 kHz 附近，像是上采样
    const cdLike = cutoff <= 24000
    const emptyUpper = ratio !== null && ratio <= 0.35
    if (cdLike && (isSharpCutoff(sharp) || emptyUpper || evidence.sfb21Notch)) {
      checks.push({
        kind: 'fakeHiRes',
        verdict: 'fail',
        messageCode: 'hiResLikelyUpsampled',
        params: {
          sampleRate: meta.sampleRate,
          cutoffHz: Math.round(cutoff)
        }
      })
    } else if (cutoff >= Math.min(nyquist * 0.7, 40000)) {
      checks.push({
        kind: 'fakeHiRes',
        verdict: 'pass',
        messageCode: 'hiResLooksOk',
        params: {
          sampleRate: meta.sampleRate,
          cutoffHz: Math.round(cutoff)
        }
      })
    } else if (isMildCutoff(sharp) || cdLike) {
      checks.push({
        kind: 'fakeHiRes',
        verdict: 'inconclusive',
        messageCode: 'hiResHardToTell',
        params: {
          sampleRate: meta.sampleRate,
          cutoffHz: Math.round(cutoff)
        }
      })
    } else {
      checks.push({
        kind: 'fakeHiRes',
        verdict: 'pass',
        messageCode: 'hiResLooksOk',
        params: {
          sampleRate: meta.sampleRate,
          cutoffHz: Math.round(cutoff)
        }
      })
    }
  }

  // 4) 假 24bit：16bit 内容垫成 24bit
  const declaredBits = meta.bitsPerSample
  const needsBitCheck =
    (declaredBits !== null && declaredBits >= 24) ||
    (claimsLossless && (declaredBits === null || declaredBits >= 24) && meta.sampleRate >= 44100)
  if (!needsBitCheck || (declaredBits !== null && declaredBits <= 16)) {
    checks.push({
      kind: 'fake24Bit',
      verdict: 'notApplicable',
      messageCode: 'bitDepthNotApplicable',
      params: declaredBits !== null ? { bits: declaredBits } : undefined
    })
  } else if (input.effectiveBits === null) {
    checks.push({
      kind: 'fake24Bit',
      verdict: 'inconclusive',
      messageCode: 'bitDepthHardToTell'
    })
  } else if (input.effectiveBits <= 16.5) {
    checks.push({
      kind: 'fake24Bit',
      verdict: 'fail',
      messageCode: 'bitDepthLikelyPadded',
      params: {
        bits: declaredBits ?? 24,
        effectiveBits: Math.round(input.effectiveBits * 10) / 10
      }
    })
  } else if (input.effectiveBits < 20) {
    checks.push({
      kind: 'fake24Bit',
      verdict: 'inconclusive',
      messageCode: 'bitDepthHardToTell',
      params: {
        bits: declaredBits ?? 24,
        effectiveBits: Math.round(input.effectiveBits * 10) / 10
      }
    })
  } else {
    checks.push({
      kind: 'fake24Bit',
      verdict: 'pass',
      messageCode: 'bitDepthLooksOk',
      params: {
        bits: declaredBits ?? 24,
        effectiveBits: Math.round(input.effectiveBits * 10) / 10
      }
    })
  }

  return checks
}

export const summarizeAudioQualityOverall = (
  checks: AudioQualityCheckResult[]
): AudioQualityDetectionResult['overall'] => {
  if (checks.some((item) => item.verdict === 'fail')) return 'suspicious'
  if (checks.some((item) => item.verdict === 'inconclusive')) return 'inconclusive'
  return 'looksOk'
}

export const buildAudioQualityDetectionResult = (input: {
  filePath: string
  meta: AudioQualityFileMeta
  samples: Float32Array
  intSamples?: Int32Array | null
}): AudioQualityDetectionResult => {
  const spectral = analyzeAverageSpectrum({
    samples: input.samples,
    sampleRate: input.meta.sampleRate
  })
  let effectiveBits: number | null = null
  if (input.intSamples && input.intSamples.length > 0) {
    effectiveBits = estimateEffectiveBitDepth(
      input.intSamples,
      input.meta.bitsPerSample
    ).effectiveBits
  }
  const checks = evaluateAudioQualityChecks({
    meta: input.meta,
    evidence: spectral.evidence,
    effectiveBits
  })
  return {
    filePath: input.filePath,
    meta: input.meta,
    evidence: spectral.evidence,
    spectrum: spectral.plot,
    cutoffHz: spectral.evidence.cutoffHz,
    checks,
    overall: summarizeAudioQualityOverall(checks)
  }
}
