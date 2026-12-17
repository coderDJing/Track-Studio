import { createRealInputFft } from '../../shared/realInputFft'
import type { SongEnergyFeatureSequence } from '../../shared/songEnergyScoring'
import { buildKickPowerEnvelope } from './songEnergyKickDrive'

/** Production 32 kHz mono analysis rate covering full 0–16 kHz (including 8–16 kHz hi-hats, rides & risers). */
export const SONG_ENERGY_ANALYSIS_SAMPLE_RATE = 32000
/** Legacy 16 kHz frontend constant retained for historical offline script compatibility. */
export const SONG_ENERGY_MODEL_SAMPLE_RATE = 16000
export const SONG_ENERGY_MODEL_CHANNELS = 1

export const FFT_SIZE = 512
export const FFT_HALF_SIZE = FFT_SIZE / 2
export const SPECTRUM_SIZE = FFT_HALF_SIZE + 1
export const FRAME_HOP_SIZE = 256
export const MEL_BAND_COUNT = 96
export const PATCH_FRAME_COUNT = 187

type MelFilter = {
  startBin: number
  coefficients: Float64Array
  centerHz: number
}

type FrontendFrontendConfig = {
  sampleRate: number
  fftSize: number
  fftHalfSize: number
  spectrumSize: number
  frameHopSize: number
  hannWindow: Float64Array
  kWeightPower: Float64Array
  melFilters: MelFilter[]
  highMelBandCount: number
  roughMinBin: number
  roughMaxBin: number
  bin800: number
  bin6000: number
  bin8000: number
  transformRealFft: (real: Float64Array, imaginary: Float64Array) => void
}

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value))

const hzToSlaneyMel = (frequency: number) => {
  const linearStep = 200 / 3
  if (frequency < 1000) return frequency / linearStep
  const minimumLogMel = 1000 / linearStep
  const logStep = Math.log(6.4) / 27
  return minimumLogMel + Math.log(frequency / 1000) / logStep
}

const slaneyMelToHz = (mel: number) => {
  const linearStep = 200 / 3
  const minimumLogMel = 1000 / linearStep
  if (mel < minimumLogMel) return mel * linearStep
  const logStep = Math.log(6.4) / 27
  return 1000 * Math.exp(logStep * (mel - minimumLogMel))
}

const frontendConfigCache = new Map<number, FrontendFrontendConfig>()

export const isSupportedSongEnergySampleRate = (sampleRate: number) =>
  sampleRate === SONG_ENERGY_ANALYSIS_SAMPLE_RATE || sampleRate === SONG_ENERGY_MODEL_SAMPLE_RATE

const getFrontendConfig = (sampleRate: number): FrontendFrontendConfig => {
  const cached = frontendConfigCache.get(sampleRate)
  if (cached) return cached

  const scale = sampleRate / SONG_ENERGY_MODEL_SAMPLE_RATE
  const fftSize = Math.round(FFT_SIZE * scale)
  const fftHalfSize = fftSize / 2
  const spectrumSize = fftHalfSize + 1
  const frameHopSize = Math.round(FRAME_HOP_SIZE * scale)

  const hannWindow = Float64Array.from(
    { length: fftSize },
    (_, index) => 0.5 * (1 - Math.cos((2 * Math.PI * index) / (fftSize - 1)))
  )

  // ITU-R BS.1770-inspired K-weighting power transfer (< 75 Hz roll-off, +4 dB presence/air shelf > 1.6 kHz)
  const kWeightPower = Float64Array.from({ length: spectrumSize }, (_, bin) => {
    const f = (bin * sampleRate) / fftSize
    if (f < 25) return 0.05
    const hp = (f * f) / (f * f + 75 * 75)
    const shelfDb = (4.0 * f * f) / (f * f + 1600 * f * 0 + 1600 * 1600)
    return hp * hp * 10 ** (shelfDb / 10)
  })

  const pointCount = MEL_BAND_COUNT + 2
  const maximumMel = hzToSlaneyMel(sampleRate / 2)
  const frequencies = Float64Array.from({ length: pointCount }, (_, index) =>
    slaneyMelToHz((index * maximumMel) / (pointCount - 1))
  )

  const melFilters: MelFilter[] = []
  for (let bandIndex = 0; bandIndex < MEL_BAND_COUNT; bandIndex += 1) {
    const left = frequencies[bandIndex]
    const center = frequencies[bandIndex + 1]
    const right = frequencies[bandIndex + 2]
    const startBin = Math.max(0, Math.ceil((left * fftSize) / sampleRate))
    const endBin = Math.min(spectrumSize - 1, Math.floor((right * fftSize) / sampleRate))
    const coefficients = new Float64Array(Math.max(0, endBin - startBin + 1))
    const slaneyNormalization = 2 / (right - left)
    for (let bin = startBin; bin <= endBin; bin += 1) {
      const frequency = (bin * sampleRate) / fftSize
      const triangle =
        frequency <= center
          ? (frequency - left) / (center - left)
          : (right - frequency) / (right - center)
      coefficients[bin - startBin] = Math.max(0, triangle) * slaneyNormalization
    }
    melFilters.push({ startBin, coefficients, centerHz: center })
  }

  const config: FrontendFrontendConfig = {
    sampleRate,
    fftSize,
    fftHalfSize,
    spectrumSize,
    frameHopSize,
    hannWindow,
    kWeightPower,
    melFilters,
    highMelBandCount: Math.max(1, melFilters.filter((f) => f.centerHz >= 4500).length),
    roughMinBin: Math.max(1, Math.ceil((150 * fftSize) / sampleRate)),
    roughMaxBin: Math.min(spectrumSize - 2, Math.floor((6400 * fftSize) / sampleRate)),
    bin800: Math.min(spectrumSize - 1, Math.round((800 * fftSize) / sampleRate)),
    bin6000: Math.min(spectrumSize - 1, Math.round((6000 * fftSize) / sampleRate)),
    bin8000: Math.round((8000 * fftSize) / sampleRate),
    transformRealFft: createRealInputFft(fftSize)
  }
  frontendConfigCache.set(sampleRate, config)
  return config
}

// Plomp-Levelt / Sethares critical-band dissonance weighted by Vassilakis amplitude-modulation depth.
const computeFrameSpectralRoughness = (
  magnitudes: Float64Array,
  presencePower: number,
  config: FrontendFrontendConfig
): number => {
  if (presencePower <= 1e-8) return 0
  const peakFreqs: number[] = []
  const peakAmps: number[] = []
  for (let bin = config.roughMinBin; bin <= config.roughMaxBin; bin += 1) {
    const a = magnitudes[bin]
    if (a <= 1e-5 || a < magnitudes[bin - 1] || a < magnitudes[bin + 1]) continue
    const alpha = magnitudes[bin - 1]
    const gamma = magnitudes[bin + 1]
    const denom = alpha - 2 * a + gamma
    const delta = Math.abs(denom) > 1e-9 ? (0.5 * (alpha - gamma)) / denom : 0
    peakFreqs.push(((bin + clamp(delta, -0.5, 0.5)) * config.sampleRate) / config.fftSize)
    peakAmps.push(a)
  }
  if (peakFreqs.length < 2) return 0
  let indices = peakAmps.map((_, index) => index)
  if (indices.length > 16) {
    indices.sort((left, right) => peakAmps[right] - peakAmps[left])
    indices = indices.slice(0, 16).sort((left, right) => peakFreqs[left] - peakFreqs[right])
  }
  let ampSum = 0
  for (const idx of indices) ampSum += peakAmps[idx]
  if (ampSum <= 1e-6) return 0

  let sum = 0
  for (let ii = 0; ii < indices.length; ii += 1) {
    const i = indices[ii]
    const f1 = peakFreqs[i]
    const a1 = peakAmps[i] / ampSum
    const s = 0.24 / (0.0207 * f1 + 18.96)
    for (let jj = ii + 1; jj < indices.length; jj += 1) {
      const j = indices[jj]
      const df = peakFreqs[j] - f1
      if (df * s > 1.4) break
      const a2 = peakAmps[j] / ampSum
      const dissonance = Math.exp(-3.5 * s * df) - Math.exp(-5.75 * s * df)
      if (dissonance <= 0) continue
      const modDepth = ((2 * Math.min(a1, a2)) / (a1 + a2)) ** 0.75
      sum += (a1 * a2) ** 0.35 * modDepth * dissonance
    }
  }
  return clamp(sum * 5.2, 0, 1)
}

export const getSongEnergyFrameHopSize = (sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE) =>
  getFrontendConfig(sampleRate).frameHopSize

export const getSongEnergyMelFrameCount = (
  sampleCount: number,
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
) => Math.floor(sampleCount / getFrontendConfig(sampleRate).frameHopSize) + 1

export const buildSongEnergyMelFrames = (
  samples: Float32Array,
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
) => {
  const config = getFrontendConfig(sampleRate)
  const frameCount = Math.floor(samples.length / config.frameHopSize) + 1
  const frames = new Float32Array(frameCount * MEL_BAND_COUNT)
  const real = new Float64Array(config.fftSize)
  const imaginary = new Float64Array(config.fftSize)
  const powerSpectrum = new Float64Array(config.spectrumSize)

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const sampleStart = frameIndex * config.frameHopSize - config.fftHalfSize
    for (let index = 0; index < config.fftSize; index += 1) {
      const sample = samples[sampleStart + index] ?? 0
      real[index] = (Number.isFinite(sample) ? sample : 0) * config.hannWindow[index]
      imaginary[index] = 0
    }
    config.transformRealFft(real, imaginary)
    for (let bin = 0; bin < config.spectrumSize; bin += 1) {
      powerSpectrum[bin] = real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
    }

    const outputOffset = frameIndex * MEL_BAND_COUNT
    for (let bandIndex = 0; bandIndex < MEL_BAND_COUNT; bandIndex += 1) {
      const filter = config.melFilters[bandIndex]
      let melPower = 0
      for (let index = 0; index < filter.coefficients.length; index += 1) {
        melPower += powerSpectrum[filter.startBin + index] * filter.coefficients[index]
      }
      frames[outputOffset + bandIndex] = Math.log10(1 + 10000 * Math.max(0, melPower))
    }
  }
  return { frames, frameCount }
}

/**
 * 特征提取层：单遍完成全频段 STFT（32 kHz 下覆盖至 16 kHz 高频打击乐与空气感）、
 * K 加权感知响度、临界频带粗糙度/谐波张力与 8 ms 低频底鼓能量包络提取。
 */
export const extractSongEnergyFeatureSequence = (params: {
  normalizedSamples: Float32Array
  rawSamples: Float32Array
  sampleRate: number
  activePatchStarts?: readonly number[]
}): SongEnergyFeatureSequence => {
  const config = getFrontendConfig(params.sampleRate)
  const { normalizedSamples } = params
  const frameCount = Math.floor(normalizedSamples.length / config.frameHopSize) + 1
  const melFrames = new Float32Array(frameCount * MEL_BAND_COUNT)
  const frameRms = new Float32Array(frameCount)
  const kWeightedRms = new Float32Array(frameCount)
  const spectralFullness = new Float32Array(frameCount)
  const lowBandRatios = new Float32Array(frameCount)
  const presenceLevel = new Float32Array(frameCount)
  const airLevel = new Float32Array(frameCount)
  const onsetFlux = new Float32Array(frameCount)
  const highBandFlux = new Float32Array(frameCount)
  const roughness = new Float32Array(frameCount)

  const real = new Float64Array(config.fftSize)
  const imaginary = new Float64Array(config.fftSize)
  const powerSpectrum = new Float64Array(config.spectrumSize)
  const magnitudes = new Float64Array(config.spectrumSize)
  const prevMel = new Float64Array(MEL_BAND_COUNT)

  let lastRoughness = 0
  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const sampleStart = frameIndex * config.frameHopSize - config.fftHalfSize
    let squareSum = 0
    let validCount = 0
    for (let index = 0; index < config.fftSize; index += 1) {
      const sampleIdx = sampleStart + index
      const raw =
        sampleIdx >= 0 && sampleIdx < normalizedSamples.length ? normalizedSamples[sampleIdx] : 0
      const sample = Number.isFinite(raw) ? raw : 0
      if (sampleIdx >= 0 && sampleIdx < normalizedSamples.length) {
        squareSum += sample * sample
        validCount += 1
      }
      real[index] = sample * config.hannWindow[index]
      imaginary[index] = 0
    }
    frameRms[frameIndex] = validCount > 0 ? Math.sqrt(squareSum / validCount) : 0

    config.transformRealFft(real, imaginary)
    powerSpectrum[0] = real[0] * real[0] + imaginary[0] * imaginary[0]
    magnitudes[0] = Math.sqrt(powerSpectrum[0])

    let kPower = 0
    let presencePower = 0
    let airPower = 0
    for (let bin = 1; bin < config.spectrumSize; bin += 1) {
      const power = real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
      powerSpectrum[bin] = power
      magnitudes[bin] = Math.sqrt(power)
      kPower += power * config.kWeightPower[bin]
      if (bin >= config.bin800 && bin <= config.bin6000) presencePower += power
      if (bin >= config.bin8000) airPower += power
    }

    kWeightedRms[frameIndex] = Math.sqrt(kPower / (config.fftSize * config.fftSize * 0.25))
    presenceLevel[frameIndex] = Math.log10(1 + 900 * (presencePower / config.fftSize))
    airLevel[frameIndex] = Math.log10(1 + 2500 * (airPower / config.fftSize))
    if (frameIndex % 2 === 0) {
      lastRoughness = computeFrameSpectralRoughness(
        magnitudes,
        presencePower / config.fftSize,
        config
      )
    }
    roughness[frameIndex] = lastRoughness

    let melSum = 0
    let lowMel = 0
    let flux = 0
    let hiFlux = 0
    const outputOffset = frameIndex * MEL_BAND_COUNT
    for (let bandIndex = 0; bandIndex < MEL_BAND_COUNT; bandIndex += 1) {
      const filter = config.melFilters[bandIndex]
      let melPower = 0
      for (let index = 0; index < filter.coefficients.length; index += 1) {
        melPower += powerSpectrum[filter.startBin + index] * filter.coefficients[index]
      }
      const value = Math.log10(1 + 10000 * Math.max(0, melPower))
      melFrames[outputOffset + bandIndex] = value
      melSum += value
      if (filter.centerHz <= 260) lowMel += value
      const diff = value > prevMel[bandIndex] ? value - prevMel[bandIndex] : 0
      flux += diff
      if (filter.centerHz >= 4500) hiFlux += diff
      prevMel[bandIndex] = value
    }

    spectralFullness[frameIndex] = melSum / MEL_BAND_COUNT
    lowBandRatios[frameIndex] = lowMel / Math.max(1, melSum)
    onsetFlux[frameIndex] = flux / MEL_BAND_COUNT
    highBandFlux[frameIndex] = hiFlux / config.highMelBandCount
  }

  return {
    durationSec: normalizedSamples.length / config.sampleRate,
    frameIntervalSec: config.frameHopSize / config.sampleRate,
    frameCount,
    frameRms,
    kWeightedRms,
    spectralFullness,
    lowBandRatios,
    presenceLevel,
    airLevel,
    onsetFlux,
    highBandFlux,
    roughness,
    activePatchStarts: params.activePatchStarts,
    melFrames,
    melBandCount: MEL_BAND_COUNT,
    kickEnvelope: buildKickPowerEnvelope(params.rawSamples, params.sampleRate)
  }
}
