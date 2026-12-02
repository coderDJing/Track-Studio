import { runArousalInference } from './songEnergyInference'
import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  CURRENT_SONG_GROOVE_ALGORITHM_VERSION,
  SONG_ENERGY_AROUSAL_MAX,
  SONG_ENERGY_AROUSAL_MIN,
  SONG_ENERGY_MODELS,
  buildSongEnergyScoreFromArousal,
  normalizeSongEnergyScore,
  type SongEnergyAnalysisV5,
  type SongEnergyCurvePoint,
  type SongEnergyCurveRole,
  type SongEnergyScorePayload
} from '../../shared/songEnergy'
import type { SongBeatGridMapV2 } from '../../shared/songBeatGridMapV2'
import {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  buildSongEnergyBeatValues,
  buildSongEnergyBeatValuesFromLines,
  normalizeSongEnergyBeatGrid,
  resolveSongEnergyMapBpm,
  type SongEnergyBeatLine,
  type SongEnergyBeatValue
} from './songEnergyBeatGrid'
import { prepareConditionalKickPattern } from './songEnergyKickPattern'
import { analyzeSongEnergyKickDrive, type SongEnergyKickDrive } from './songEnergyKickDrive'
import { scoreWeakKickGroove } from './songEnergyWeakKickGroove'
import {
  buildAlignedSongGrooveBeats,
  summarizeAlignedSongGroove,
  SONG_GROOVE_WINDOW_BEATS
} from './songEnergyGroove'
import {
  buildSongEnergyMelFrames,
  getSongEnergyMelFrameCount,
  FFT_HALF_SIZE,
  FFT_SIZE,
  FRAME_HOP_SIZE,
  MEL_BAND_COUNT,
  PATCH_FRAME_COUNT,
  SONG_ENERGY_MODEL_CHANNELS,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from './songEnergyMel'

export {
  buildSongEnergyBeatLinesFromMap,
  buildSongEnergyBeatValuesFromLines,
  normalizeSongEnergyBeatGrid,
  resolveSongEnergyMapBpm
} from './songEnergyBeatGrid'
export { disposeOnnxValues } from './songEnergyInference'
export { SONG_ENERGY_MODEL_CHANNELS, SONG_ENERGY_MODEL_SAMPLE_RATE, buildSongEnergyMelFrames }

const PATCH_HOP_FRAMES = 93
const SUSTAINED_WINDOW_SECONDS = 24
const SUSTAINED_WINDOW_PATCHES = Math.max(
  1,
  Math.round(
    SUSTAINED_WINDOW_SECONDS / ((PATCH_HOP_FRAMES * FRAME_HOP_SIZE) / SONG_ENERGY_MODEL_SAMPLE_RATE)
  )
)
const MIN_ACTIVE_PATCH_RMS = 0.001
const SEGMENT_SECONDS = 12
const MIN_SEGMENT_SECONDS = 8
const MAX_SEGMENT_SECONDS = 16
const SEGMENT_EDGE_RATIO = 0.08
const HIGH_ENERGY_SCORE_THRESHOLD = 55
const RHYTHMIC_FLUX_REFERENCE = 0.1
export type SongEnergyModelResult = SongEnergyScorePayload & {
  analysis: SongEnergyAnalysisV5
}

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
  gainLimits: readonly [number, number] = [0.5, 2.5]
) => {
  const blockSize = Math.max(1, Math.round(0.4 * SONG_ENERGY_MODEL_SAMPLE_RATE))
  const blockHop = Math.max(1, Math.round(0.1 * SONG_ENERGY_MODEL_SAMPLE_RATE))
  const blockRms: number[] = []
  let truePeak = 0
  for (let index = 0; index < samples.length; index += 1) {
    truePeak = Math.max(truePeak, Math.abs(Number(samples[index]) || 0))
  }
  for (let start = 0; start + blockSize <= samples.length; start += blockHop) {
    let sumSquares = 0
    for (let index = start; index < start + blockSize; index += 1) {
      const sample = Number(samples[index]) || 0
      sumSquares += sample * sample
    }
    const rms = Math.sqrt(sumSquares / blockSize)
    if (rms > 1e-5) blockRms.push(rms)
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

const isActiveEnergyPatch = (samples: Float32Array, patchStartFrame: number) => {
  const startSample = Math.max(0, patchStartFrame * FRAME_HOP_SIZE - FFT_HALF_SIZE)
  const endSample = Math.min(
    samples.length,
    patchStartFrame * FRAME_HOP_SIZE + (PATCH_FRAME_COUNT - 1) * FRAME_HOP_SIZE + FFT_HALF_SIZE
  )
  let sumSquares = 0
  let count = 0
  const requiredPower = MIN_ACTIVE_PATCH_RMS ** 2 * (endSample - startSample)
  for (let index = startSample; index < endSample; index += 1) {
    const sample = samples[index]
    if (!Number.isFinite(sample)) continue
    sumSquares += sample * sample
    // Even if every remaining sample were zero, this patch would already qualify.
    if (sumSquares > requiredPower) return true
    count += 1
  }
  return count > 0 && Math.sqrt(sumSquares / count) >= MIN_ACTIVE_PATCH_RMS
}

const collectActivePatchStarts = (samples: Float32Array, frameCount: number): number[] => {
  const starts: number[] = []
  for (
    let startFrame = 0;
    startFrame + PATCH_FRAME_COUNT <= frameCount;
    startFrame += PATCH_HOP_FRAMES
  ) {
    if (isActiveEnergyPatch(samples, startFrame)) {
      starts.push(startFrame)
    }
  }
  return starts
}

export const aggregateSongArousal = (values: readonly number[]): number | null => {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right)
  if (sorted.length <= 0) return null
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[middle]
  return (sorted[middle - 1] + sorted[middle]) / 2
}

const mean = (values: readonly number[]) =>
  values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0

const percentile = (values: readonly number[], ratio: number) => {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right)
  if (sorted.length <= 0) return 0
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1))
  return sorted[index]
}

const calculateSustainedArousal = (values: readonly number[], starts: readonly number[]) => {
  const arousalAboveMinimum = (value: number) =>
    Math.max(0, Math.min(SONG_ENERGY_AROUSAL_MAX, value) - SONG_ENERGY_AROUSAL_MIN)
  let bestWindowSum = 0
  let windowSum = 0
  let runStart = 0

  for (let index = 0; index < values.length; index += 1) {
    if (index > 0 && starts[index] - starts[index - 1] !== PATCH_HOP_FRAMES) {
      runStart = index
      windowSum = 0
    }
    windowSum += arousalAboveMinimum(values[index])
    if (index - runStart >= SUSTAINED_WINDOW_PATCHES) {
      windowSum -= arousalAboveMinimum(values[index - SUSTAINED_WINDOW_PATCHES])
    }
    bestWindowSum = Math.max(bestWindowSum, windowSum)
  }

  // A partial run contributes only for the portion of the 24-second window it covers.
  return SONG_ENERGY_AROUSAL_MIN + bestWindowSum / SUSTAINED_WINDOW_PATCHES
}

const arousalToScore = (value: number) => buildSongEnergyScoreFromArousal(value)?.energyScore ?? 0

export const summarizeSongEnergyPredictions = (params: {
  deam: readonly number[]
  emomusic: readonly number[]
  patchStarts: readonly number[]
}): SongEnergyAnalysisV5 | null => {
  if (
    params.deam.length <= 0 ||
    params.deam.length !== params.emomusic.length ||
    params.deam.length !== params.patchStarts.length
  ) {
    return null
  }
  const ensemble = params.deam.map((value, index) => (value + params.emomusic[index]) / 2)
  if (!ensemble.every(Number.isFinite)) return null
  const sustainedArousal = calculateSustainedArousal(ensemble, params.patchStarts)
  const medianArousal = aggregateSongArousal(ensemble)
  if (medianArousal === null) return null

  const disagreements = params.deam.map((value, index) => Math.abs(value - params.emomusic[index]))
  const adjacentChanges = ensemble.slice(1).map((value, index) => Math.abs(value - ensemble[index]))
  const disagreementPenalty = Math.min(40, mean(disagreements) * 20)
  const instabilityPenalty = Math.min(25, (aggregateSongArousal(adjacentChanges) ?? 0) * 20)
  const lowEvidencePenalty = Math.max(0, SUSTAINED_WINDOW_PATCHES - ensemble.length) * 1.5
  const confidence = normalizeSongEnergyScore(
    100 - disagreementPenalty - instabilityPenalty - lowEvidencePenalty
  )
  const lowArousal = percentile(ensemble, 0.1)
  const highArousal = percentile(ensemble, 0.9)

  return {
    version: 5,
    model: 'musicnn-deam-emomusic',
    sustainedScore: arousalToScore(sustainedArousal),
    averageScore: arousalToScore(mean(ensemble)),
    medianScore: arousalToScore(medianArousal),
    peakScore: arousalToScore(highArousal),
    rangeScore: normalizeSongEnergyScore(((highArousal - lowArousal) / 8) * 100) ?? 0,
    confidence: confidence ?? 0,
    patchCount: ensemble.length
  }
}

const sortedFinite = (values: readonly number[]) =>
  values.filter(Number.isFinite).sort((left, right) => left - right)

const percentileOfSorted = (sorted: readonly number[], ratio: number) => {
  if (sorted.length === 0) return 0
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(ratio * sorted.length)))]
}

const percentileNumber = (values: readonly number[], ratio: number) =>
  percentileOfSorted(sortedFinite(values), ratio)

const clampScore = (value: number) => normalizeSongEnergyScore(value) ?? 0

export const scoreSongEnergyLowFrequency = (frameRatios: readonly number[]) =>
  clampScore(percentileNumber(frameRatios, 0.6) * 135)

export const normalizeRhythmicFluxScore = (value: unknown) => {
  const flux = Number(value)
  if (!Number.isFinite(flux) || flux <= 0) return 0
  return clampScore((1 - Math.exp(-flux / RHYTHMIC_FLUX_REFERENCE)) * 100)
}

const summarizeBeatPhraseTransitions = (params: {
  beatValues: readonly SongEnergyBeatValue[]
  phraseSize?: number
}) => {
  const beatValues = params.beatValues
  if (beatValues.length < 32) return null

  const phraseSize = Math.max(4, Math.round(params.phraseSize ?? 16))
  const phrases: Array<{ rms: number; low: number }> = []
  for (let index = 0; index + phraseSize <= beatValues.length; index += phraseSize) {
    const phrase = beatValues.slice(index, index + phraseSize)
    phrases.push({
      rms: mean(phrase.map((value) => value.rms)),
      low: mean(phrase.map((value) => value.low))
    })
  }
  if (phrases.length < 2) return null

  const phraseRms = phrases.map((phrase) => phrase.rms)
  const sortedPhraseRms = sortedFinite(phraseRms)
  const typicalRms = Math.max(1e-5, percentileOfSorted(sortedPhraseRms, 0.5))
  const lowBoundary = percentileOfSorted(sortedPhraseRms, 0.35)
  const highBoundary = percentileOfSorted(sortedPhraseRms, 0.65)
  let strongestDrop = 0
  let strongestBreakdown = 0
  for (let index = 1; index < phrases.length; index += 1) {
    const before = phrases[index - 1]
    const after = phrases[index]
    const rmsRise = (after.rms - before.rms) / typicalRms
    const lowRise = after.low - before.low
    const rmsFall = (before.rms - after.rms) / typicalRms
    if (before.rms <= lowBoundary && after.rms >= highBoundary) {
      strongestDrop = Math.max(strongestDrop, rmsRise * 62 + Math.max(0, lowRise) * 90)
    }
    if (before.rms >= highBoundary && after.rms <= lowBoundary) {
      strongestBreakdown = Math.max(strongestBreakdown, rmsFall * 62 + Math.max(0, -lowRise) * 90)
    }
  }
  const phraseDeviation = Math.sqrt(mean(phraseRms.map((value) => (value - typicalRms) ** 2)))
  const phraseStability = clampScore(100 - (phraseDeviation / typicalRms) * 85)
  return {
    dropScore: clampScore(strongestDrop),
    breakdownScore: clampScore(strongestBreakdown),
    phraseStability
  }
}

export type SongEnergyTemporalSegment = {
  startSeconds: number
  endSeconds: number
  modelScore: number
  activityScore: number
  rhythmicScore: number
  lowFrequencyScore: number
}

export type SongEnergyTemporalSummary = {
  representativeScore: number
  sustainedScore: number
  peakScore: number
  rangeScore: number
  dropScore: number
  breakdownScore: number
  mainSectionScore: number
  highEnergyCoverageScore: number
  coverageForTotal: number
  drivingForTotal: number
  drivingScore: number
  structureEvidenceScore: number
  dropCount: number
  breakdownCount: number
  confidence: number
  energyCurve: SongEnergyCurvePoint[]
}

const summarizeSegmentRole = (params: {
  index: number
  segmentCount: number
  score: number
  previousScore: number
  lowBoundary: number
  highBoundary: number
}) => {
  const edgeCount =
    params.segmentCount >= 4 ? Math.max(1, Math.floor(params.segmentCount * SEGMENT_EDGE_RATIO)) : 0
  if (edgeCount > 0 && params.index < edgeCount) return 'intro' as const
  if (edgeCount > 0 && params.index >= params.segmentCount - edgeCount) return 'outro' as const
  const rise = params.score - params.previousScore
  const fall = params.previousScore - params.score
  if (rise >= 10 && params.score >= params.highBoundary) return 'drop' as const
  if (fall >= 10 && params.score <= params.lowBoundary) return 'breakdown' as const
  if (params.score >= params.highBoundary) return 'high' as const
  if (params.score <= params.lowBoundary) return 'build' as const
  return 'steady' as const
}

export const summarizeSongEnergyTemporalSegments = (
  segments: readonly SongEnergyTemporalSegment[],
  interpolateCoverage = false
): SongEnergyTemporalSummary | null => {
  const validSegments = segments.filter(
    (segment) =>
      Number.isFinite(segment.startSeconds) &&
      Number.isFinite(segment.endSeconds) &&
      segment.endSeconds > segment.startSeconds &&
      [
        segment.modelScore,
        segment.activityScore,
        segment.rhythmicScore,
        segment.lowFrequencyScore
      ].every(Number.isFinite)
  )
  if (validSegments.length <= 0) return null

  const segmentScore = (segment: SongEnergyTemporalSegment) =>
    segment.modelScore * 0.68 +
    segment.activityScore * 0.2 +
    segment.rhythmicScore * 0.08 +
    segment.lowFrequencyScore * 0.04
  const scores = validSegments.map((segment) => clampScore(segmentScore(segment)))
  const sortedScores = sortedFinite(scores)
  const lowBoundary = Math.min(100, percentileOfSorted(sortedScores, 0.35) + 4)
  const highBoundary = Math.max(0, percentileOfSorted(sortedScores, 0.65) - 4)
  const edgeCount =
    validSegments.length >= 4
      ? Math.max(1, Math.floor(validSegments.length * SEGMENT_EDGE_RATIO))
      : 0
  const coreStart = edgeCount
  const coreEnd = Math.max(coreStart + 1, validSegments.length - edgeCount)
  const coreScores = scores.slice(coreStart, coreEnd)
  const sortedCore = sortedFinite(coreScores)
  const coreMedian = percentileOfSorted(sortedCore, 0.5)
  const upperCutoff = percentileOfSorted(sortedCore, 0.55)
  const upperScores = coreScores.filter((score) => score >= upperCutoff)
  const upperMean = mean(upperScores.length > 0 ? upperScores : coreScores)
  const sustainedWindow = Math.min(3, coreScores.length)
  let sustainedScore = 0
  for (let index = 0; index <= coreScores.length - sustainedWindow; index += 1) {
    sustainedScore = Math.max(
      sustainedScore,
      mean(coreScores.slice(index, index + sustainedWindow))
    )
  }
  const peakScore = percentileOfSorted(sortedCore, 0.9)
  const rangeScore = clampScore(((peakScore - percentileOfSorted(sortedCore, 0.1)) / 65) * 100)
  let coreSeconds = 0
  let highEnergySeconds = 0
  let fractionalSeconds = 0
  for (let index = coreStart; index < coreEnd; index += 1) {
    const segment = validSegments[index]
    const seconds = segment.endSeconds - segment.startSeconds
    coreSeconds += seconds
    if (scores[index] >= HIGH_ENERGY_SCORE_THRESHOLD) highEnergySeconds += seconds
    if (interpolateCoverage) {
      // The hard threshold on the rounded score lies at 54.5 on the continuous scale.
      const fraction = Math.min(
        1,
        Math.max(0, segmentScore(segment) - (HIGH_ENERGY_SCORE_THRESHOLD - 1))
      )
      fractionalSeconds += seconds * fraction
    }
  }
  const highEnergyCoverageScore = clampScore((highEnergySeconds / coreSeconds) * 100)
  const coverageForTotal = interpolateCoverage
    ? (100 * fractionalSeconds) / coreSeconds
    : highEnergyCoverageScore

  const curve: SongEnergyCurvePoint[] = validSegments.map((segment, index) => {
    const previousScore = scores[Math.max(0, index - 1)]
    const nextScore = scores[Math.min(scores.length - 1, index + 1)]
    const smoothedScore = clampScore(previousScore * 0.2 + scores[index] * 0.6 + nextScore * 0.2)
    const role = summarizeSegmentRole({
      index,
      segmentCount: validSegments.length,
      score: smoothedScore,
      previousScore,
      lowBoundary,
      highBoundary
    })
    return {
      timeMs: Math.round((segment.startSeconds + segment.endSeconds) * 500),
      score: smoothedScore,
      role
    }
  })

  const dropStrengths: number[] = []
  const breakdownStrengths: number[] = []
  const evidenceStrengths: number[] = []
  for (let index = Math.max(1, coreStart); index < coreEnd; index += 1) {
    const previousScore = scores[index - 1]
    const currentScore = scores[index]
    const transition = currentScore - previousScore
    const previous = validSegments[index - 1]
    const current = validSegments[index]
    const evidenceRise =
      (current.activityScore - previous.activityScore) * 0.45 +
      (current.rhythmicScore - previous.rhythmicScore) * 0.35 +
      (current.lowFrequencyScore - previous.lowFrequencyScore) * 0.2
    const evidenceFall = -evidenceRise
    if (Math.abs(evidenceRise) >= 5) evidenceStrengths.push(Math.abs(evidenceRise))
    if (
      previousScore <= lowBoundary &&
      currentScore >= highBoundary &&
      transition >= 8 &&
      (evidenceRise >= 5 || transition >= 18)
    ) {
      dropStrengths.push(transition + Math.max(0, evidenceRise) * 0.5)
    }
    if (
      previousScore >= highBoundary &&
      currentScore <= lowBoundary &&
      transition <= -8 &&
      (evidenceFall >= 5 || transition <= -18)
    ) {
      breakdownStrengths.push(-transition + Math.max(0, evidenceFall) * 0.5)
    }
  }
  const strongestDrop = dropStrengths.length > 0 ? Math.max(...dropStrengths) : 0
  const strongestBreakdown = breakdownStrengths.length > 0 ? Math.max(...breakdownStrengths) : 0
  const topDrops = [...dropStrengths].sort((left, right) => right - left).slice(0, 3)
  const topBreakdowns = [...breakdownStrengths].sort((left, right) => right - left).slice(0, 3)
  const dropScore = clampScore(strongestDrop * 2.4 + mean(topDrops) * 0.8)
  const breakdownScore = clampScore(strongestBreakdown * 2.4 + mean(topBreakdowns) * 0.8)
  const dynamicWeight = Math.min(1, rangeScore / 70)
  const positiveSlopes = scores
    .slice(1)
    .map((score, index) => score - scores[index])
    .filter((slope) => slope > 0)
  const slopeContribution =
    mean(positiveSlopes.sort((left, right) => right - left).slice(0, 3)) * 1.8
  const drivingWithCoverage = (coverage: number) =>
    clampScore(sustainedScore * 0.35 + coverage * 0.35 + slopeContribution)
  const drivingScore = drivingWithCoverage(highEnergyCoverageScore)
  const structureEvidenceScore = clampScore(mean(evidenceStrengths) * 2.5)
  const representativeScore = clampScore(
    coreMedian * (0.42 - dynamicWeight * 0.12) +
      upperMean * (0.34 + dynamicWeight * 0.18) +
      sustainedScore * 0.24 +
      Math.min(12, coverageForTotal * 0.08)
  )
  const confidence = clampScore(
    Math.min(100, validSegments.length * 8) -
      (validSegments.length < 3 ? 18 : 0) -
      Math.max(0, 25 - highEnergyCoverageScore) * 0.2
  )

  return {
    representativeScore,
    sustainedScore,
    peakScore,
    rangeScore,
    dropScore,
    breakdownScore,
    mainSectionScore: upperMean,
    highEnergyCoverageScore,
    coverageForTotal,
    drivingForTotal: interpolateCoverage ? drivingWithCoverage(coverageForTotal) : drivingScore,
    drivingScore,
    structureEvidenceScore,
    dropCount: dropStrengths.length,
    breakdownCount: breakdownStrengths.length,
    confidence,
    energyCurve: curve
  }
}

export const buildSongEnergyTemporalSegments = (params: {
  modelScores: readonly number[]
  patchStarts: readonly number[]
  frameRms: readonly number[]
  frameFlux: readonly number[]
  lowBandRatios: readonly number[]
  bpm?: number
  firstBeatMs?: number
  beatLines?: readonly SongEnergyBeatLine[]
}) => {
  if (params.modelScores.length <= 0 || params.modelScores.length !== params.patchStarts.length) {
    return []
  }
  const durationSeconds = (params.frameRms.length * FRAME_HOP_SIZE) / SONG_ENERGY_MODEL_SAMPLE_RATE
  const bpm = Number(params.bpm)
  const segmentSeconds =
    Number.isFinite(bpm) && bpm > 0
      ? Math.max(MIN_SEGMENT_SECONDS, Math.min(MAX_SEGMENT_SECONDS, (16 * 60) / bpm))
      : SEGMENT_SECONDS
  const firstBeatSeconds = Math.max(0, Number(params.firstBeatMs || 0) / 1000)
  const segmentStart = firstBeatSeconds > 0.5 ? 0 : firstBeatSeconds
  const bounds = (values: readonly number[], low: number, high: number) => {
    const sorted = sortedFinite(values)
    const floor = percentileOfSorted(sorted, low)
    return [floor, Math.max(floor + 1e-5, percentileOfSorted(sorted, high))] as const
  }
  const [rmsLow, rmsHigh] = bounds(params.frameRms, 0.1, 0.9)
  const [fluxLow, fluxHigh] = bounds(params.frameFlux, 0.2, 0.9)
  const [lowBandLow, lowBandHigh] = bounds(params.lowBandRatios, 0.2, 0.85)
  const segments: SongEnergyTemporalSegment[] = []
  const appendSegment = (startSeconds: number, endSeconds: number) => {
    const modelValues: number[] = []
    for (let index = 0; index < params.patchStarts.length; index += 1) {
      const patchCenterSeconds =
        (params.patchStarts[index] * FRAME_HOP_SIZE) / SONG_ENERGY_MODEL_SAMPLE_RATE +
        (PATCH_FRAME_COUNT * FRAME_HOP_SIZE) / SONG_ENERGY_MODEL_SAMPLE_RATE / 2
      if (patchCenterSeconds >= startSeconds && patchCenterSeconds < endSeconds) {
        modelValues.push(params.modelScores[index])
      }
    }
    const firstFrame = Math.max(
      0,
      Math.floor((startSeconds * SONG_ENERGY_MODEL_SAMPLE_RATE) / FRAME_HOP_SIZE)
    )
    const lastFrame = Math.min(
      params.frameRms.length,
      Math.max(
        firstFrame + 1,
        Math.ceil((endSeconds * SONG_ENERGY_MODEL_SAMPLE_RATE) / FRAME_HOP_SIZE)
      )
    )
    const rmsValues = params.frameRms.slice(firstFrame, lastFrame)
    const fluxValues = params.frameFlux.slice(firstFrame, lastFrame)
    const lowBandValues = params.lowBandRatios.slice(firstFrame, lastFrame)
    if (modelValues.length <= 0 || rmsValues.length <= 0) return
    const localRms = mean(rmsValues)
    const localFlux = percentileNumber(fluxValues, 0.8)
    const localLowBand = mean(lowBandValues)
    segments.push({
      startSeconds,
      endSeconds,
      modelScore: mean(modelValues),
      activityScore: clampScore(((localRms - rmsLow) / (rmsHigh - rmsLow)) * 100),
      rhythmicScore: clampScore(((localFlux - fluxLow) / (fluxHigh - fluxLow)) * 100),
      lowFrequencyScore: clampScore(
        ((localLowBand - lowBandLow) / (lowBandHigh - lowBandLow)) * 100
      )
    })
  }
  const beatLines = params.beatLines
  if (beatLines && beatLines.length >= 2) {
    // Dynamic：分析窗口由真实拍线 ordinal 决定，保持 16 拍一段，最后一段对齐曲尾。
    for (let index = 0; index + 1 < beatLines.length; index += 16) {
      const startSeconds = beatLines[index].sec
      const endSeconds = index + 16 < beatLines.length ? beatLines[index + 16].sec : durationSeconds
      if (endSeconds > startSeconds) appendSegment(startSeconds, endSeconds)
    }
  } else {
    for (
      let startSeconds = segmentStart;
      startSeconds < durationSeconds;
      startSeconds += segmentSeconds
    ) {
      appendSegment(startSeconds, Math.min(durationSeconds, startSeconds + segmentSeconds))
    }
  }
  return segments
}

const scoreAcousticDancefloor = (
  {
    danceabilityScore,
    rhythmicScore,
    dropScore
  }: {
    danceabilityScore: number
    rhythmicScore: number
    dropScore: number
  },
  lowFrequencyScore: number
) =>
  clampScore(
    danceabilityScore * 0.5 + rhythmicScore * 0.2 + lowFrequencyScore * 0.2 + dropScore * 0.1
  )

export const getSongDanceabilityBpmFit = (bpm?: number) => {
  const bpmValue = Number(bpm)
  return Number.isFinite(bpmValue) && bpmValue > 0
    ? clampScore(
        bpmValue >= 85 && bpmValue <= 175
          ? 100
          : bpmValue < 85
            ? 55 + ((bpmValue - 60) / 25) * 45
            : 100 - ((bpmValue - 175) / 35) * 45
      )
    : 50
}

export const scoreSongDanceability = (
  bpmFit: number,
  rhythmicScore: number,
  activeRatio: number,
  phraseStability: number
) =>
  clampScore(bpmFit * 0.25 + rhythmicScore * 0.4 + activeRatio * 100 * 0.2 + phraseStability * 0.15)

const getOctaveAwareDanceabilityBpmFit = (bpm?: number) => {
  if (bpm === undefined || !Number.isFinite(bpm) || bpm <= 0) return getSongDanceabilityBpmFit(bpm)
  return Math.max(...[bpm / 2, bpm, bpm * 2].map(getSongDanceabilityBpmFit))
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
  const rhythmicScore = normalizeRhythmicFluxScore(percentileNumber(frameFlux, 0.8))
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
  const dancefloorScore = scoreAcousticDancefloor(
    { danceabilityScore, rhythmicScore, dropScore },
    lowFrequencyScore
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

export type ShortClipEnergyEvidence = {
  unroundedScore: number
  frameRms: readonly number[]
  possiblePatches: number
  activePatches: number
  windowPatches: number
  typicalScore: number
}

export type SongEnergyScoreContributions = {
  structural: number
  sustained: number
  dancefloor: number
  rhythmic: number
  driving: number
}

type SongEnergyModelInput = {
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
  version: 12 | 14 | 15 | typeof CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  normalizeInput: (raw: Float32Array) => { samples: Float32Array } = normalizeEnergyInputLevel,
  interpolateCoverage = false
): Promise<SongEnergyModelResult | null> => {
  if (
    params.sampleRate !== SONG_ENERGY_MODEL_SAMPLE_RATE ||
    params.channels !== SONG_ENERGY_MODEL_CHANNELS
  ) {
    throw new Error(`song energy model requires ${SONG_ENERGY_MODEL_SAMPLE_RATE} Hz mono PCM`)
  }
  const rawSamples = toFloat32Samples(params.pcmData)
  params.onDiagnosticPhase?.('energy:normalize-input')
  const { samples } = normalizeInput(rawSamples)
  if (samples.length < SONG_ENERGY_MODEL_SAMPLE_RATE * 3) return null
  const durationAudioSec = samples.length / SONG_ENERGY_MODEL_SAMPLE_RATE
  const dynamicBeatLines = params.beatGridMapAudio
    ? buildSongEnergyBeatLinesFromMap(params.beatGridMapAudio, durationAudioSec)
    : null
  if (params.beatGridMapAudio && !dynamicBeatLines) {
    // 完整网格无法在当前解码区间展开时不能退回首段固定分桶。
    throw new Error('dynamic song energy requires a full-length beat grid and decoded audio')
  }
  const beatLines = dynamicBeatLines ?? undefined
  const fixedKickGrid =
    version === 12 || beatLines ? null : normalizeSongEnergyBeatGrid(params.bpm, params.firstBeatMs)
  if (version !== 12 && !beatLines && !fixedKickGrid) return null
  const effectiveBpm = params.beatGridMapAudio
    ? resolveSongEnergyMapBpm(params.beatGridMapAudio)
    : params.bpm
  const patchStarts = collectActivePatchStarts(samples, getSongEnergyMelFrameCount(samples.length))
  if (patchStarts.length <= 0) return null
  params.onDiagnosticPhase?.('energy:mel-frames')
  const { frames, frameCount } = buildSongEnergyMelFrames(samples)
  const predictions = await runArousalInference(frames, patchStarts, params.onDiagnosticPhase)
  const analysis = summarizeSongEnergyPredictions({ ...predictions, patchStarts })
  if (!analysis) return null
  let kickDriveScore: number | undefined
  let grooveScore: number | undefined
  if (version !== 12) {
    params.onDiagnosticPhase?.('energy:kick-drive')
    const beatTimes = beatLines
      ? beatLines.map((line) => line.sec)
      : fixedKickGrid
        ? buildFixedSongEnergyBeatTimes(fixedKickGrid, durationAudioSec)
        : []
    const mel = { frames, frameCount }
    const aligned =
      beatTimes.length > SONG_GROOVE_WINDOW_BEATS
        ? buildAlignedSongGrooveBeats(mel, beatTimes)
        : null
    grooveScore = aligned ? summarizeAlignedSongGroove(aligned) : undefined
    let kick: SongEnergyKickDrive | null
    if (version === 14) {
      kick = analyzeSongEnergyKickDrive(rawSamples, beatTimes)
    } else {
      const pattern = prepareConditionalKickPattern(rawSamples, beatTimes)
      kick =
        version >= 16 && pattern && aligned
          ? scoreWeakKickGroove(pattern, mel, aligned.beatTimes, aligned.cells)
          : (pattern?.relaxed ?? null)
    }
    kickDriveScore = kick?.score ?? 0
    if (kick) params.onKickDriveEvidence?.(kick)
  }
  params.onDiagnosticPhase?.('energy:summarize-acoustics')
  const acoustic = summarizeAcousticEnergy(
    {
      samples,
      frames,
      frameCount,
      bpm: effectiveBpm,
      firstBeatMs: params.firstBeatMs,
      beatLines,
      kickDriveScore
    },
    version === 12 ? getSongDanceabilityBpmFit(effectiveBpm) : undefined
  )
  params.onLowFrequencyEvidence?.(acoustic.lowBandRatios, acoustic.lowFrequencyScore)
  const ensembleScores = predictions.deam.map((value, index) =>
    arousalToScore((value + predictions.emomusic[index]) / 2)
  )
  const temporal = summarizeSongEnergyTemporalSegments(
    buildSongEnergyTemporalSegments({
      modelScores: ensembleScores,
      patchStarts,
      frameRms: acoustic.frameRms,
      frameFlux: acoustic.frameFlux,
      lowBandRatios: acoustic.lowBandRatios,
      bpm: effectiveBpm,
      firstBeatMs: params.firstBeatMs,
      beatLines
    }),
    interpolateCoverage
  )
  const sustainedEnergy = analysis.sustainedScore
  const structuralScore = temporal?.representativeScore ?? sustainedEnergy
  const dropScore = temporal
    ? clampScore(temporal.dropScore * 0.7 + acoustic.dropScore * 0.3)
    : acoustic.dropScore
  const breakdownScore = temporal
    ? clampScore(temporal.breakdownScore * 0.7 + acoustic.breakdownScore * 0.3)
    : acoustic.breakdownScore
  const dancefloorWithCoverage = (coverage: number) =>
    clampScore(acoustic.dancefloorScore * 0.85 + dropScore * 0.1 + coverage * 0.05)
  const dancefloorScore = dancefloorWithCoverage(temporal?.highEnergyCoverageScore ?? 50)
  const dancefloorForTotal =
    interpolateCoverage && temporal
      ? dancefloorWithCoverage(temporal.coverageForTotal)
      : dancefloorScore
  // Keep the v12 driving estimate when no sections can be scored, so the new signal enters only
  // through the 20% acoustic term × 85% dancefloor blend × 20% final score.
  const drivingScore =
    temporal?.drivingForTotal ??
    (kickDriveScore === undefined
      ? acoustic.dancefloorScore
      : scoreAcousticDancefloor(acoustic, scoreSongEnergyLowFrequency(acoustic.lowBandRatios)))
  const structural = structuralScore * 0.42
  const sustained = sustainedEnergy * 0.28
  const dancefloor = dancefloorForTotal * 0.2
  const rhythmic = acoustic.rhythmicScore * 0.05
  const driving = drivingScore * 0.05
  const unroundedScore = structural + sustained + dancefloor + rhythmic + driving
  const combinedScore = clampScore(unroundedScore)
  params.onScoreContributions?.({ structural, sustained, dancefloor, rhythmic, driving })
  params.onShortClipEvidence?.({
    unroundedScore,
    frameRms: acoustic.frameRms,
    possiblePatches: Math.max(
      0,
      1 + Math.floor((frameCount - PATCH_FRAME_COUNT) / PATCH_HOP_FRAMES)
    ),
    activePatches: patchStarts.length,
    windowPatches: SUSTAINED_WINDOW_PATCHES,
    typicalScore: Math.min(analysis.averageScore, analysis.medianScore)
  })
  const combinedConfidence = clampScore(
    analysis.confidence * 0.65 +
      acoustic.activeRatio * 100 * 0.15 +
      (temporal?.confidence ?? 50) * 0.2 -
      Math.max(0, 35 - (temporal?.structureEvidenceScore ?? 35)) * 0.1 -
      Math.max(0, 40 - acoustic.danceabilityScore) * 0.15
  )
  const enrichedAnalysis: SongEnergyAnalysisV5 = {
    ...analysis,
    version,
    model: SONG_ENERGY_MODELS[version],
    sustainedScore: combinedScore,
    confidence: combinedConfidence,
    danceabilityScore: acoustic.danceabilityScore,
    dancefloorScore,
    dropScore,
    breakdownScore,
    rhythmicScore: acoustic.rhythmicScore,
    ...(version >= 14 ? { grooveAlgorithmVersion: CURRENT_SONG_GROOVE_ALGORITHM_VERSION } : {}),
    ...(grooveScore === undefined ? {} : { grooveScore }),
    ...(temporal
      ? {
          peakScore: clampScore(analysis.peakScore * 0.65 + temporal.peakScore * 0.35),
          rangeScore: clampScore(analysis.rangeScore * 0.6 + temporal.rangeScore * 0.4),
          mainSectionScore: temporal.mainSectionScore,
          highEnergyCoverageScore: temporal.highEnergyCoverageScore,
          dropCount: temporal.dropCount,
          breakdownCount: temporal.breakdownCount,
          drivingScore: temporal.drivingScore,
          energyCurve: temporal.energyCurve
        }
      : {})
  }
  return {
    energyScore: enrichedAnalysis.sustainedScore,
    energyAlgorithmVersion: enrichedAnalysis.version,
    analysis: enrichedAnalysis
  }
}

export const analyzeSongEnergyWithModel = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, CURRENT_SONG_ENERGY_ALGORITHM_VERSION)

export const analyzeSongEnergyV15ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 15)

export const analyzeSongEnergyV14ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 14)

export const scoreSongEnergyCoverageForBenchmark = async (params: SongEnergyModelInput) =>
  (await analyzeSongEnergy(params, 14, normalizeEnergyInputLevel, true))?.energyScore ?? null

export const analyzeSongEnergyV12ForBenchmark = (params: SongEnergyModelInput) =>
  analyzeSongEnergy(params, 12)

export const analyzeSongEnergyLevelForBenchmark = (
  params: SongEnergyModelInput,
  normalizeInput: (raw: Float32Array) => { samples: Float32Array }
) => analyzeSongEnergy(params, 14, normalizeInput)
