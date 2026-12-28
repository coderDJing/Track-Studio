import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  normalizeSongEnergyScore
} from '../../shared/songEnergy'
import type { SongBeatGridMapV2 } from '../../shared/songBeatGridMapV2'
import {
  buildSongEnergyBeatLinesFromMap,
  buildSongEnergyBeatValues,
  buildSongEnergyBeatValuesFromLines,
  normalizeSongEnergyBeatGrid,
  resolveSongEnergyMapBpm,
  type SongEnergyBeatLine
} from './songEnergyBeatGrid'
import type { SongEnergyKickDrive } from './songEnergyKickDrive'
import {
  getOctaveAwareDanceabilityBpmFit,
  getSongDanceabilityBpmFit,
  normalizeRhythmicFluxScore,
  scoreSongDanceability,
  scoreSongEnergyFeatures,
  scoreSongEnergyLowFrequency,
  type ShortClipEnergyEvidence,
  type SongEnergyModelResult,
  type SongEnergyScoreContributions
} from '../../shared/songEnergyScoring'
import {
  DEFAULT_PATCH_HOP_FRAMES,
  aggregateSongArousal,
  buildSongEnergyTemporalSegments,
  summarizeBeatPhraseTransitions,
  summarizeSongEnergyPredictions,
  summarizeSongEnergyTemporalSegments,
  type SongEnergyTemporalSegment,
  type SongEnergyTemporalSummary
} from '../../shared/songEnergyTemporal'
import {
  FFT_HALF_SIZE,
  FFT_SIZE,
  FRAME_HOP_SIZE,
  MEL_BAND_COUNT,
  PATCH_FRAME_COUNT,
  SONG_ENERGY_ANALYSIS_SAMPLE_RATE,
  SONG_ENERGY_MODEL_CHANNELS,
  SONG_ENERGY_MODEL_SAMPLE_RATE,
  buildSongEnergyMelFrames,
  extractSongEnergyFeatureSequence,
  getSongEnergyFrameHopSize,
  getSongEnergyMelFrameCount,
  isSupportedSongEnergySampleRate
} from './songEnergyMel'

export {
  SONG_ENERGY_ANALYSIS_SAMPLE_RATE,
  SONG_ENERGY_MODEL_CHANNELS,
  SONG_ENERGY_MODEL_SAMPLE_RATE,
  aggregateSongArousal,
  buildSongEnergyBeatLinesFromMap,
  buildSongEnergyBeatValuesFromLines,
  buildSongEnergyMelFrames,
  buildSongEnergyTemporalSegments,
  getSongDanceabilityBpmFit,
  normalizeRhythmicFluxScore,
  normalizeSongEnergyBeatGrid,
  resolveSongEnergyMapBpm,
  scoreSongDanceability,
  scoreSongEnergyLowFrequency,
  summarizeSongEnergyPredictions,
  summarizeSongEnergyTemporalSegments,
  type ShortClipEnergyEvidence,
  type SongEnergyModelResult,
  type SongEnergyScoreContributions,
  type SongEnergyTemporalSegment,
  type SongEnergyTemporalSummary
}

const MIN_ACTIVE_PATCH_RMS = 0.001

const mean = (values: readonly number[]) =>
  values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0

const sortedFinite = (values: readonly number[]) =>
  values.filter(Number.isFinite).sort((left, right) => left - right)

const percentileOfSorted = (sorted: readonly number[], ratio: number) => {
  if (sorted.length === 0) return 0
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(ratio * sorted.length)))]
}

const clampScore = (value: number) => normalizeSongEnergyScore(value) ?? 0

const toFloat32Samples = (value: ArrayBuffer | ArrayBufferView): Float32Array => {
  if (value instanceof Float32Array) return value
  if (value instanceof ArrayBuffer) return new Float32Array(value)
  const usableBytes = Math.floor(value.byteLength / 4) * 4
  if (usableBytes <= 0) return new Float32Array()
  if (value.byteOffset % 4 === 0 && usableBytes === value.byteLength) {
    return new Float32Array(value.buffer, value.byteOffset, usableBytes / 4)
  }
  const copy = new Uint8Array(usableBytes)
  copy.set(new Uint8Array(value.buffer, value.byteOffset, usableBytes))
  return new Float32Array(copy.buffer)
}

export const normalizeEnergyInputLevel = (
  samples: Float32Array,
  gainLimits: readonly [number, number] = [0.5, 2.5],
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
) => {
  const blockSize = Math.max(1, Math.round(0.4 * sampleRate))
  const blockHop = Math.max(1, Math.round(0.1 * sampleRate))
  const blockRms: number[] = []
  let truePeak = 0
  const addBlock = (sumSquares: number) => {
    const rms = Math.sqrt(sumSquares / blockSize)
    if (rms > 1e-5) blockRms.push(rms)
  }
  if (blockSize === 4 * blockHop) {
    // Four overlapping blocks share each sample. Keep their additions in sample
    // order, including at the loudness gate. Subtracting prefix sums loses precision.
    let oldest = 0
    let second = 0
    let third = 0
    for (let start = 0; start < samples.length; start += blockHop) {
      const end = Math.min(samples.length, start + blockHop)
      let newest = 0
      for (let index = start; index < end; index += 1) {
        const sample = samples[index] || 0
        truePeak = Math.max(truePeak, Math.abs(sample))
        const power = sample * sample
        oldest += power
        second += power
        third += power
        newest += power
      }
      if (end >= blockSize && end === start + blockHop) addBlock(oldest)
      oldest = second
      second = third
      third = newest
    }
  } else {
    // At non-integral 100 ms strides the independently rounded boundaries differ.
    for (let index = 0; index < samples.length; index += 1) {
      truePeak = Math.max(truePeak, Math.abs(samples[index] || 0))
    }
    for (let start = 0; start + blockSize <= samples.length; start += blockHop) {
      let sumSquares = 0
      for (let index = start; index < start + blockSize; index += 1) {
        const sample = samples[index] || 0
        sumSquares += sample * sample
      }
      addBlock(sumSquares)
    }
  }
  if (blockRms.length <= 0) return { samples, loudnessDb: -100, truePeakDb: -100 }
  const ungatedPower = mean(blockRms.map((value) => value * value))
  const gatePower = ungatedPower * 0.1
  const gated = blockRms.filter((value) => value * value >= gatePower)
  const integratedPower = mean((gated.length > 0 ? gated : blockRms).map((value) => value * value))
  const loudnessDb = 20 * Math.log10(Math.max(1e-5, Math.sqrt(integratedPower)))
  const truePeakDb = 20 * Math.log10(Math.max(1e-5, truePeak))
  const targetDb = -18
  const unclampedGain = 10 ** ((targetDb - loudnessDb) / 20)
  const gain = Math.max(gainLimits[0], Math.min(gainLimits[1], unclampedGain))
  const safeGain = truePeak > 0 ? Math.min(gain, 0.98 / truePeak) : gain
  if (Math.abs(safeGain - 1) < 0.01) return { samples, loudnessDb, truePeakDb }
  const normalized = new Float32Array(samples.length)
  for (let index = 0; index < samples.length; index += 1) {
    normalized[index] = samples[index] * safeGain
  }
  return { samples: normalized, loudnessDb, truePeakDb }
}

const isActiveEnergyPatch = (
  samples: Float32Array,
  patchStartFrame: number,
  frameHopSize: number,
  fftHalfSize: number
) => {
  const startSample = Math.max(0, patchStartFrame * frameHopSize - fftHalfSize)
  const endSample = Math.min(
    samples.length,
    patchStartFrame * frameHopSize + (PATCH_FRAME_COUNT - 1) * frameHopSize + fftHalfSize
  )
  let sumSquares = 0
  let count = 0
  const requiredPower = MIN_ACTIVE_PATCH_RMS ** 2 * (endSample - startSample)
  for (let index = startSample; index < endSample; index += 1) {
    const sample = samples[index]
    if (!Number.isFinite(sample)) continue
    sumSquares += sample * sample
    if (sumSquares > requiredPower) return true
    count += 1
  }
  return count > 0 && Math.sqrt(sumSquares / count) >= MIN_ACTIVE_PATCH_RMS
}

export const collectActivePatchStarts = (
  samples: Float32Array,
  frameCount: number,
  sampleRate: number
): number[] => {
  const frameHopSize = getSongEnergyFrameHopSize(sampleRate)
  const fftHalfSize = frameHopSize
  const starts: number[] = []
  for (
    let startFrame = 0;
    startFrame + PATCH_FRAME_COUNT <= frameCount;
    startFrame += DEFAULT_PATCH_HOP_FRAMES
  ) {
    if (isActiveEnergyPatch(samples, startFrame, frameHopSize, fftHalfSize)) {
      starts.push(startFrame)
    }
  }
  return starts
}

export const summarizeAcousticEnergy = (
  params: {
    samples: Float32Array
    frames: Float32Array
    frameCount: number
    bpm?: number
    firstBeatMs?: number
    beatLines?: readonly SongEnergyBeatLine[]
    kickDriveScore?: number
  },
  bpmFit = getOctaveAwareDanceabilityBpmFit(params.bpm)
) => {
  const frameRms: number[] = []
  const frameFlux: number[] = []
  const lowBandRatios: number[] = []
  const previousMelBands = new Float64Array(MEL_BAND_COUNT)
  for (let frameIndex = 0; frameIndex < params.frameCount; frameIndex += 1) {
    const sampleStart = Math.max(0, frameIndex * FRAME_HOP_SIZE - FFT_HALF_SIZE)
    const sampleEnd = Math.min(params.samples.length, sampleStart + FFT_SIZE)
    let squareSum = 0
    for (let sampleIndex = sampleStart; sampleIndex < sampleEnd; sampleIndex += 1) {
      const value = Number(params.samples[sampleIndex] || 0)
      squareSum += value * value
    }
    frameRms.push(sampleEnd > sampleStart ? Math.sqrt(squareSum / (sampleEnd - sampleStart)) : 0)
    let totalMelEnergy = 0
    let lowMelEnergy = 0
    let melFlux = 0
    const melOffset = frameIndex * MEL_BAND_COUNT
    for (let bandIndex = 0; bandIndex < MEL_BAND_COUNT; bandIndex += 1) {
      const value = Math.max(0, Number(params.frames[melOffset + bandIndex] || 0))
      totalMelEnergy += value
      if (bandIndex < 14) lowMelEnergy += value
      if (value > previousMelBands[bandIndex]) melFlux += value - previousMelBands[bandIndex]
      previousMelBands[bandIndex] = value
    }
    frameFlux.push(melFlux / Math.max(1, totalMelEnergy))
    lowBandRatios.push(lowMelEnergy / Math.max(1, totalMelEnergy))
  }
  const sortedRms = sortedFinite(frameRms)
  const rmsFloor = percentileOfSorted(sortedRms, 0.2)
  const rmsP90 = percentileOfSorted(sortedRms, 0.9)
  const rmsCeiling = Math.max(rmsFloor + 1e-5, rmsP90)
  const activeRatio =
    frameRms.filter((value) => value >= rmsFloor + (rmsCeiling - rmsFloor) * 0.25).length /
    Math.max(1, frameRms.length)
  const sortedFlux = sortedFinite(frameFlux)
  const rhythmicScore = normalizeRhythmicFluxScore(percentileOfSorted(sortedFlux, 0.8))
  const lowFrequencyScore = params.kickDriveScore ?? scoreSongEnergyLowFrequency(lowBandRatios)
  const beatValues =
    params.beatLines && params.beatLines.length >= 2
      ? buildSongEnergyBeatValuesFromLines({ frameRms, lowBandRatios, beatLines: params.beatLines })
      : buildSongEnergyBeatValues({
          frameRms,
          lowBandRatios,
          bpm: params.bpm,
          firstBeatMs: params.firstBeatMs
        })
  const beatPhraseScales = beatValues
    ? [4, 8, 16, 32].map((phraseSize) => summarizeBeatPhraseTransitions({ beatValues, phraseSize }))
    : []
  const beatPhrase = beatPhraseScales[2]
  const weightedBeatPhrase = (key: 'dropScore' | 'breakdownScore') => {
    const weights = [0.15, 0.2, 0.4, 0.25]
    return clampScore(
      beatPhraseScales.reduce((sum, value, index) => sum + (value?.[key] ?? 0) * weights[index], 0)
    )
  }
  const phraseStability = beatPhrase?.phraseStability ?? 50
  const danceabilityScore = scoreSongDanceability(
    bpmFit,
    rhythmicScore,
    activeRatio,
    phraseStability
  )
  const rollingWindow = Math.max(
    1,
    Math.round((8 * SONG_ENERGY_MODEL_SAMPLE_RATE) / FRAME_HOP_SIZE)
  )
  let rollingSum = 0
  let maxRolling = 0
  for (let index = 0; index < frameRms.length; index += 1) {
    rollingSum += frameRms[index]
    if (index >= rollingWindow) rollingSum -= frameRms[index - rollingWindow]
    if (index >= rollingWindow - 1) maxRolling = Math.max(maxRolling, rollingSum / rollingWindow)
  }
  const typicalRms = Math.max(1e-5, percentileOfSorted(sortedRms, 0.5))
  const dropScore = beatPhrase
    ? clampScore(
        weightedBeatPhrase('dropScore') * 0.75 +
          clampScore(((maxRolling / typicalRms - 1) / 2.5) * 100) * 0.25
      )
    : clampScore(((maxRolling / typicalRms - 1) / 2.5) * 100)
  const rmsContrast = clampScore(((rmsP90 - rmsFloor) / typicalRms) * 35)
  const breakdownScore = beatPhrase
    ? clampScore(weightedBeatPhrase('breakdownScore') * 0.75 + rmsContrast * 0.25)
    : rmsContrast
  const dancefloorScore = clampScore(
    danceabilityScore * 0.5 + rhythmicScore * 0.2 + lowFrequencyScore * 0.2 + dropScore * 0.1
  )
  return {
    danceabilityScore,
    dancefloorScore,
    dropScore,
    breakdownScore,
    rhythmicScore,
    activeRatio,
    phraseStability,
    frameRms,
    frameFlux,
    lowBandRatios,
    lowFrequencyScore
  }
}

export type SongEnergyModelInput = {
  pcmData: ArrayBuffer | ArrayBufferView
  sampleRate: number
  channels: number
  bpm?: number
  firstBeatMs?: number
  /** Dynamic：完整 audio 坐标网格；提供时会以其拍线 ordinal 分桶与切窗。 */
  beatGridMapAudio?: SongBeatGridMapV2
  onDiagnosticPhase?: (phase: string) => void
  onLowFrequencyEvidence?: (frameRatios: readonly number[], score: number) => void
  onKickDriveEvidence?: (drive: SongEnergyKickDrive) => void
  onScoreContributions?: (contributions: SongEnergyScoreContributions) => void
  onShortClipEvidence?: (evidence: ShortClipEnergyEvidence) => void
}

const analyzeSongEnergy = async (
  params: SongEnergyModelInput,
  version: 12 | 14 | 15 | 16 | 18 | typeof CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  normalizeInput?: (raw: Float32Array) => { samples: Float32Array },
  interpolateCoverage = false
): Promise<SongEnergyModelResult | null> => {
  if (
    !isSupportedSongEnergySampleRate(params.sampleRate) ||
    params.channels !== SONG_ENERGY_MODEL_CHANNELS
  ) {
    throw new Error(
      `song energy analyzer requires ${SONG_ENERGY_ANALYSIS_SAMPLE_RATE} Hz (or ${SONG_ENERGY_MODEL_SAMPLE_RATE} Hz) mono PCM`
    )
  }
  const rawSamples = toFloat32Samples(params.pcmData)
  params.onDiagnosticPhase?.('energy:normalize-input')
  const normGainBounds: [number, number] = version >= 17 ? [0.22, 2.5] : [0.5, 2.5]
  const { samples } = normalizeInput
    ? normalizeInput(rawSamples)
    : normalizeEnergyInputLevel(rawSamples, normGainBounds, params.sampleRate)
  if (samples.length < params.sampleRate * 3) return null

  const frameCount = getSongEnergyMelFrameCount(samples.length, params.sampleRate)
  const activePatchStarts = collectActivePatchStarts(samples, frameCount, params.sampleRate)
  if (activePatchStarts.length <= 0) return null

  params.onDiagnosticPhase?.('energy:extract-features')
  const features = extractSongEnergyFeatureSequence({
    normalizedSamples: samples,
    rawSamples,
    sampleRate: params.sampleRate,
    activePatchStarts
  })

  params.onDiagnosticPhase?.('energy:score-features')
  return scoreSongEnergyFeatures(
    features,
    {
      bpm: params.bpm,
      firstBeatMs: params.firstBeatMs,
      beatGridMapAudio: params.beatGridMapAudio
    },
    {
      version,
      interpolateCoverage,
      onLowFrequencyEvidence: params.onLowFrequencyEvidence,
      onKickDriveEvidence: params.onKickDriveEvidence,
      onScoreContributions: params.onScoreContributions,
      onShortClipEvidence: params.onShortClipEvidence
    }
  )
}

export const analyzeSongEnergyWithModel = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, CURRENT_SONG_ENERGY_ALGORITHM_VERSION)

export const analyzeSongEnergyV18ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 18)

export const analyzeSongEnergyV16ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 16)

export const analyzeSongEnergyV15ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 15)

export const analyzeSongEnergyV14ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 14)

export const scoreSongEnergyCoverageForBenchmark = async (params: SongEnergyModelInput) =>
  (await analyzeSongEnergy(params, 14, undefined, true))?.energyScore ?? null

export const analyzeSongEnergyV12ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 12)

export const analyzeSongEnergyLevelForBenchmark = (
  params: SongEnergyModelInput,
  normalizeInput: (raw: Float32Array) => { samples: Float32Array }
) => analyzeSongEnergy(params, 14, normalizeInput)
