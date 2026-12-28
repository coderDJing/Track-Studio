import {
  SONG_ENERGY_AROUSAL_MAX,
  SONG_ENERGY_AROUSAL_MIN,
  buildSongEnergyScoreFromArousal,
  normalizeSongEnergyScore,
  type SongEnergyAnalysisV5,
  type SongEnergyCurvePoint,
  type SongEnergyCurveRole
} from './songEnergy'
import {
  DEFAULT_SONG_ENERGY_FRAME_SECONDS,
  type SongEnergyBeatLine,
  type SongEnergyBeatValue
} from './songEnergyBeatGrid'

export const DEFAULT_PATCH_FRAME_COUNT = 187
export const DEFAULT_PATCH_HOP_FRAMES = 93
const SUSTAINED_WINDOW_SECONDS = 24
const SEGMENT_SECONDS = 12
const MIN_SEGMENT_SECONDS = 8
const MAX_SEGMENT_SECONDS = 16
const SEGMENT_EDGE_RATIO = 0.08
const MAX_ADAPTIVE_EDGE_TRIM_RATIO = 0.38
const HIGH_ENERGY_SCORE_THRESHOLD = 55
const COVERAGE_START = 54
const COVERAGE_FULL = 70
const BOUNDARY_MARGIN = 4

export const clampUnit = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value))
export const clampEnergyScore = (value: number) => normalizeSongEnergyScore(value) ?? 0
export const saturateCurve = (value: number, reference: number) =>
  clampUnit(1 - Math.exp(-Math.max(0, value) / reference), 0, 1)

export const meanNumbers = (values: readonly number[]) =>
  values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0

export const sortedFiniteNumbers = (values: readonly number[]) =>
  values.filter(Number.isFinite).sort((left, right) => left - right)

export const percentileOfSortedNumbers = (sorted: ArrayLike<number>, ratio: number) => {
  if (sorted.length === 0) return 0
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(ratio * sorted.length)))]
}

export const percentileNumber = (values: readonly number[], ratio: number) =>
  percentileOfSortedNumbers(sortedFiniteNumbers(values), ratio)

const meanSortedTail = (sorted: ArrayLike<number>, ratio: number) => {
  if (!sorted.length) return 0
  const first = Math.max(0, Math.min(sorted.length - 1, Math.floor(ratio * sorted.length))) || 0
  let sum = 0
  for (let i = first; i < sorted.length; i++) sum += sorted[i]
  return sum / (sorted.length - first)
}

export const topTailMean = (values: readonly number[], startRatio: number) =>
  meanSortedTail(sortedFiniteNumbers(values), startRatio)

// Each feature uses the same frame bounds. Reuse one private buffer so sorting a
// window never reorders the recording or allocates a second copy of the tail.
export function createEnergyWindowStats(start: number, end: number) {
  const buffer = new Float64Array(end - start)
  const order = (source: ArrayLike<number>) => {
    const limit = Math.min(source.length, end)
    let count = 0
    for (let i = start; i < limit; i++) {
      // Match sliceNumbers followed by sortedFiniteNumbers, including NaN and gaps.
      const value = Number(source[i]) || 0
      if (Number.isFinite(value)) buffer[count++] = value
    }
    return (count === buffer.length ? buffer : buffer.subarray(0, count)).sort()
  }
  return {
    percentile: (source: ArrayLike<number>, ratio: number) =>
      percentileOfSortedNumbers(order(source), ratio),
    topTailMean: (source: ArrayLike<number>, ratio: number) => meanSortedTail(order(source), ratio)
  }
}

export const sliceNumbers = (source: ArrayLike<number>, start: number, end: number): number[] => {
  const lo = Math.max(0, start)
  const hi = Math.min(source.length, Math.max(lo, end))
  const out = new Array<number>(hi - lo)
  for (let i = lo; i < hi; i += 1) out[i - lo] = Number(source[i]) || 0
  return out
}

export const aggregateSongArousal = (values: readonly number[]): number | null => {
  const sorted = sortedFiniteNumbers(values)
  if (sorted.length <= 0) return null
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[middle]
  return (sorted[middle - 1] + sorted[middle]) / 2
}

export const getSustainedWindowPatches = (frameIntervalSec = DEFAULT_SONG_ENERGY_FRAME_SECONDS) =>
  Math.max(1, Math.round(SUSTAINED_WINDOW_SECONDS / (DEFAULT_PATCH_HOP_FRAMES * frameIntervalSec)))

const calculateSustainedArousal = (
  values: readonly number[],
  starts: readonly number[],
  windowPatches = getSustainedWindowPatches(),
  effectiveDenominatorPatches = windowPatches
) => {
  const arousalAboveMinimum = (value: number) =>
    Math.max(0, Math.min(SONG_ENERGY_AROUSAL_MAX, value) - SONG_ENERGY_AROUSAL_MIN)
  let bestWindowSum = 0
  let windowSum = 0
  let runStart = 0

  for (let index = 0; index < values.length; index += 1) {
    if (index > 0 && starts[index] - starts[index - 1] !== DEFAULT_PATCH_HOP_FRAMES) {
      runStart = index
      windowSum = 0
    }
    windowSum += arousalAboveMinimum(values[index])
    if (index - runStart >= windowPatches) {
      windowSum -= arousalAboveMinimum(values[index - windowPatches])
    }
    bestWindowSum = Math.max(bestWindowSum, windowSum)
  }

  return SONG_ENERGY_AROUSAL_MIN + bestWindowSum / Math.max(1, effectiveDenominatorPatches)
}

const arousalToScore = (value: number) => buildSongEnergyScoreFromArousal(value)?.energyScore ?? 0

export const summarizeSongEnergyPredictions = (params: {
  deam: readonly number[]
  emomusic: readonly number[]
  patchStarts: readonly number[]
  effectiveWindowPatches?: number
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
  const windowPatches = getSustainedWindowPatches()
  const sustainedArousal = calculateSustainedArousal(
    ensemble,
    params.patchStarts,
    windowPatches,
    params.effectiveWindowPatches ?? windowPatches
  )
  const medianArousal = aggregateSongArousal(ensemble)
  if (medianArousal === null) return null

  const disagreements = params.deam.map((value, index) => Math.abs(value - params.emomusic[index]))
  const adjacentChanges = ensemble.slice(1).map((value, index) => Math.abs(value - ensemble[index]))
  const disagreementPenalty = Math.min(40, meanNumbers(disagreements) * 20)
  const instabilityPenalty = Math.min(25, (aggregateSongArousal(adjacentChanges) ?? 0) * 20)
  const lowEvidencePenalty = Math.max(0, windowPatches - ensemble.length) * 1.5
  const confidence = normalizeSongEnergyScore(
    100 - disagreementPenalty - instabilityPenalty - lowEvidencePenalty
  )
  const sorted = sortedFiniteNumbers(ensemble)
  const lowArousal =
    sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.1) - 1))] ?? 0
  const highArousal =
    sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1))] ?? 0

  return {
    version: 5,
    model: 'musicnn-deam-emomusic',
    sustainedScore: arousalToScore(sustainedArousal),
    averageScore: arousalToScore(meanNumbers(ensemble)),
    medianScore: arousalToScore(medianArousal),
    peakScore: arousalToScore(highArousal),
    rangeScore: normalizeSongEnergyScore(((highArousal - lowArousal) / 8) * 100) ?? 0,
    confidence: confidence ?? 0,
    patchCount: ensemble.length
  }
}

export const summarizeBeatPhraseTransitions = (params: {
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
      rms: meanNumbers(phrase.map((value) => value.rms)),
      low: meanNumbers(phrase.map((value) => value.low))
    })
  }
  if (phrases.length < 2) return null

  const phraseRms = phrases.map((phrase) => phrase.rms)
  const sortedPhraseRms = sortedFiniteNumbers(phraseRms)
  const typicalRms = Math.max(1e-5, percentileOfSortedNumbers(sortedPhraseRms, 0.5))
  const lowBoundary = percentileOfSortedNumbers(sortedPhraseRms, 0.35)
  const highBoundary = percentileOfSortedNumbers(sortedPhraseRms, 0.65)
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
  const phraseDeviation = Math.sqrt(
    meanNumbers(phraseRms.map((value) => (value - typicalRms) ** 2))
  )
  const phraseStability = clampEnergyScore(100 - (phraseDeviation / typicalRms) * 85)
  return {
    dropScore: clampEnergyScore(strongestDrop),
    breakdownScore: clampEnergyScore(strongestBreakdown),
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
  directPsychoacoustic?: boolean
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
  coreStart: number
  coreEnd: number
  energyCurve: SongEnergyCurvePoint[]
}

const resolveAdaptiveCoreBounds = (scores: readonly number[]) => {
  if (scores.length < 4) return { coreStart: 0, coreEnd: Math.max(1, scores.length) }
  const sortedAll = sortedFiniteNumbers(scores)
  const p80 = percentileOfSortedNumbers(sortedAll, 0.8)
  const baseTrim = Math.max(1, Math.floor(scores.length * SEGMENT_EDGE_RATIO))
  const maxSideTrim = Math.floor(scores.length * MAX_ADAPTIVE_EDGE_TRIM_RATIO)
  const minCoreLen = Math.max(2, Math.ceil(scores.length * 0.3))

  let coreStart = baseTrim
  while (
    coreStart < maxSideTrim &&
    scores.length - baseTrim - coreStart > minCoreLen &&
    scores[coreStart] <= p80 - 14
  ) {
    coreStart += 1
  }
  let coreEnd = scores.length - baseTrim
  while (
    scores.length - coreEnd < maxSideTrim &&
    coreEnd - coreStart > minCoreLen &&
    scores[coreEnd - 1] <= p80 - 14
  ) {
    coreEnd -= 1
  }
  return { coreStart, coreEnd: Math.max(coreStart + 1, coreEnd) }
}

const summarizeSegmentRole = (params: {
  index: number
  coreStart: number
  coreEnd: number
  score: number
  previousScore: number
  lowBoundary: number
  highBoundary: number
  useV19: boolean
}): SongEnergyCurveRole => {
  if (params.index < params.coreStart) return 'intro'
  if (params.index >= params.coreEnd) return 'outro'
  // v19 的曲线与计数共用去重后的转折，避免平滑把一次转折提前或重复标注。
  if (!params.useV19) {
    const rise = params.score - params.previousScore
    const fall = params.previousScore - params.score
    if (rise >= 10 && params.score >= params.highBoundary) return 'drop'
    if (fall >= 10 && params.score <= params.lowBoundary) return 'breakdown'
  }
  if (params.score >= params.highBoundary) return 'high'
  if (params.score <= params.lowBoundary) return 'build'
  return 'steady'
}

type EnergyTransition = {
  role: 'drop' | 'breakdown'
  peakIndex: number
  lastIndex: number
  strength: number
}

// 每个窗口的前后半段分别取与相邻窗口共有的能量。短暂冲高只有在相邻窗口
// 也能维持时才会得到推动力加分。按秒加权以兼容动态拍格和不足 16 拍的尾段。
const measureHeldEnergy = (
  segments: readonly SongEnergyTemporalSegment[],
  scores: readonly number[],
  coreStart: number,
  coreEnd: number
) => {
  let totalSeconds = 0
  let weightedLevel = 0
  for (let index = coreStart; index < coreEnd; index += 1) {
    const seconds = segments[index].endSeconds - segments[index].startSeconds
    const left = Math.min(scores[index], scores[Math.max(coreStart, index - 1)])
    const right = Math.min(scores[index], scores[Math.min(coreEnd - 1, index + 1)])
    weightedLevel += ((left + right) / 2) * seconds
    totalSeconds += seconds
  }
  return weightedLevel / totalSeconds
}

const legacySlopeContribution = (scores: readonly number[]) => {
  const positiveSlopes = scores
    .slice(1)
    .map((score, index) => score - scores[index])
    .filter((slope) => slope > 0)
  return meanNumbers(positiveSlopes.sort((left, right) => right - left).slice(0, 3)) * 1.8
}

// A drop can carry the energy of a track even if its breakdown lowers continuous
// drive. Require a return of rhythmic activity that lasts into the next window.
export const measureRhythmicReentry = (
  segments: readonly (SongEnergyTemporalSegment & { lowPulse: number })[],
  curve: readonly SongEnergyCurvePoint[]
) => {
  let best = 0
  for (let i = 1; i + 1 < segments.length; i++) {
    if (curve[i]?.role !== 'drop') continue
    const before = segments[i - 1]
    const current = segments[i]
    const next = segments[i + 1]
    const lift = Math.min(current.rhythmicScore, next.rhythmicScore) - before.rhythmicScore
    // Require a change in the shape of the bass envelope, independent of gain.
    const pulseLift = Math.min(current.lowPulse, next.lowPulse) - before.lowPulse
    const held = Math.min(current.modelScore, next.modelScore)
    const support = clampUnit((held - COVERAGE_START) / (COVERAGE_FULL - COVERAGE_START))
    const high = Math.max(current.modelScore, next.modelScore)
    const rhythmicReturn = clampUnit(Math.min(lift / 18, pulseLift / 0.5))
    best = Math.max(best, high * support * rhythmicReturn)
  }
  return best
}

export const summarizeSongEnergyTemporalSegments = (
  segments: readonly SongEnergyTemporalSegment[],
  interpolateCoverage = false,
  adaptiveIntroOutro = false,
  useV19 = false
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
    segment.directPsychoacoustic
      ? segment.modelScore
      : segment.modelScore * 0.68 +
        segment.activityScore * 0.2 +
        segment.rhythmicScore * 0.08 +
        segment.lowFrequencyScore * 0.04
  const scores = validSegments.map((segment) => clampEnergyScore(segmentScore(segment)))
  const sortedScores = sortedFiniteNumbers(scores)
  const lowBoundary = Math.min(100, percentileOfSortedNumbers(sortedScores, 0.35) + BOUNDARY_MARGIN)
  const highBoundary = Math.max(0, percentileOfSortedNumbers(sortedScores, 0.65) - BOUNDARY_MARGIN)

  const baseEdgeCount =
    validSegments.length >= 4
      ? Math.max(1, Math.floor(validSegments.length * SEGMENT_EDGE_RATIO))
      : 0
  const baseStart = baseEdgeCount
  const baseEnd = Math.max(baseStart + 1, validSegments.length - baseEdgeCount)

  const { coreStart, coreEnd } = adaptiveIntroOutro
    ? resolveAdaptiveCoreBounds(scores)
    : {
        coreStart: baseStart,
        coreEnd: baseEnd
      }

  const coreScores = scores.slice(coreStart, coreEnd)
  const sortedCore = sortedFiniteNumbers(coreScores)
  const coreMedian = percentileOfSortedNumbers(sortedCore, 0.5)
  const upperCutoff = percentileOfSortedNumbers(sortedCore, 0.55)
  const upperScores = coreScores.filter((score) => score >= upperCutoff)
  const upperMean = meanNumbers(upperScores.length > 0 ? upperScores : coreScores)
  const sustainedWindow = Math.min(3, coreScores.length)
  let sustainedScore = 0
  for (let index = 0; index <= coreScores.length - sustainedWindow; index += 1) {
    sustainedScore = Math.max(
      sustainedScore,
      meanNumbers(coreScores.slice(index, index + sustainedWindow))
    )
  }
  const peakScore = percentileOfSortedNumbers(sortedCore, 0.9)
  const lowRef = adaptiveIntroOutro
    ? percentileOfSortedNumbers(sortedScores, 0.1)
    : percentileOfSortedNumbers(sortedCore, 0.1)
  const rangeScore = clampEnergyScore(((peakScore - lowRef) / (adaptiveIntroOutro ? 55 : 65)) * 100)

  let coverageSpanSeconds = 0
  let highEnergySeconds = 0
  let fractionalSeconds = 0
  for (let index = baseStart; index < baseEnd; index += 1) {
    const segment = validSegments[index]
    const seconds = segment.endSeconds - segment.startSeconds
    coverageSpanSeconds += seconds
    if (adaptiveIntroOutro) {
      const progressiveWeight = clampUnit(
        (segmentScore(segment) - COVERAGE_START) / (COVERAGE_FULL - COVERAGE_START)
      )
      highEnergySeconds += seconds * progressiveWeight
      fractionalSeconds += seconds * progressiveWeight
    } else {
      if (scores[index] >= HIGH_ENERGY_SCORE_THRESHOLD) highEnergySeconds += seconds
      if (interpolateCoverage) {
        const fraction = Math.min(
          1,
          Math.max(0, segmentScore(segment) - (HIGH_ENERGY_SCORE_THRESHOLD - 1))
        )
        fractionalSeconds += seconds * fraction
      }
    }
  }
  const highEnergyCoverageScore = clampEnergyScore(
    (highEnergySeconds / Math.max(1e-6, coverageSpanSeconds)) * 100
  )
  const coverageForTotal = interpolateCoverage
    ? (100 * fractionalSeconds) / Math.max(1e-6, coverageSpanSeconds)
    : highEnergyCoverageScore

  const curve: SongEnergyCurvePoint[] = validSegments.map((segment, index) => {
    const previousScore = scores[Math.max(0, index - 1)]
    const nextScore = scores[Math.min(scores.length - 1, index + 1)]
    const smoothedScore = clampEnergyScore(
      previousScore * 0.2 + scores[index] * 0.6 + nextScore * 0.2
    )
    const role = summarizeSegmentRole({
      index,
      coreStart,
      coreEnd,
      score: smoothedScore,
      previousScore,
      lowBoundary,
      highBoundary,
      useV19
    })
    return {
      timeMs: Math.round((segment.startSeconds + segment.endSeconds) * 500),
      score: smoothedScore,
      role
    }
  })

  const events: EnergyTransition[] = []
  const recordTransition = (index: number, role: EnergyTransition['role'], strength: number) => {
    const previous = events.at(-1)
    // 单步与跨两步检测可能连续命中同一个边沿。只合并相邻同向命中，
    // 保留最强的落点，遇到反向变化立即分开。
    if (useV19 && previous?.role === role && previous.lastIndex === index - 1) {
      previous.lastIndex = index
      if (strength > previous.strength) {
        previous.peakIndex = index
        previous.strength = strength
      }
      return
    }
    events.push({ role, peakIndex: index, lastIndex: index, strength })
  }
  const evidenceStrengths: number[] = []
  const transStart = adaptiveIntroOutro ? 1 : Math.max(1, coreStart)
  const transEnd = adaptiveIntroOutro ? validSegments.length : coreEnd
  const maxStep = adaptiveIntroOutro ? 2 : 1
  const relativeHighBoundary = adaptiveIntroOutro ? Math.max(highBoundary, 46) : highBoundary

  for (let index = transStart; index < transEnd; index += 1) {
    let bestDrop = 0
    let bestBreakdown = 0
    for (let step = 1; step <= maxStep; step += 1) {
      const prevIdx = index - step
      if (prevIdx < 0) continue
      if (step === 2) {
        const mid = scores[index - 1]
        const lo = Math.min(scores[prevIdx], scores[index])
        const hi = Math.max(scores[prevIdx], scores[index])
        if (mid < lo - 2 || mid > hi + 2) continue
      }
      const previousScore = scores[prevIdx]
      const currentScore = scores[index]
      const transition = currentScore - previousScore
      const previous = validSegments[prevIdx]
      const current = validSegments[index]
      const evidenceRise =
        (current.activityScore - previous.activityScore) * 0.45 +
        (current.rhythmicScore - previous.rhythmicScore) * 0.35 +
        (current.lowFrequencyScore - previous.lowFrequencyScore) * 0.2
      const evidenceFall = -evidenceRise
      if (step === 1 && Math.abs(evidenceRise) >= 5) {
        evidenceStrengths.push(Math.abs(evidenceRise))
      }
      const discount = step === 2 ? 0.88 : 1
      // 强转折的高能侧若已达到满覆盖强度，且有相邻高能窗口支持，
      // 允许它略低于曲内相对阈值。孤立尖峰和弱转折仍须通过相对阈值。
      const strongTransition = Math.abs(transition) >= 18
      const highNeighbor = transition > 0 ? scores[index + 1] : scores[prevIdx - 1]
      const effectiveHighBoundary =
        useV19 && strongTransition && highNeighbor >= COVERAGE_FULL - BOUNDARY_MARGIN
          ? Math.min(relativeHighBoundary, COVERAGE_FULL)
          : relativeHighBoundary
      if (
        previousScore <= lowBoundary &&
        currentScore >= effectiveHighBoundary &&
        transition >= 8 &&
        (evidenceRise >= 5 || strongTransition)
      ) {
        bestDrop = Math.max(bestDrop, (transition + Math.max(0, evidenceRise) * 0.5) * discount)
      }
      if (
        previousScore >= effectiveHighBoundary &&
        currentScore <= lowBoundary &&
        transition <= -8 &&
        (evidenceFall >= 5 || strongTransition)
      ) {
        bestBreakdown = Math.max(
          bestBreakdown,
          (-transition + Math.max(0, evidenceFall) * 0.5) * discount
        )
      }
    }
    if (bestDrop > 0) recordTransition(index, 'drop', bestDrop)
    if (bestBreakdown > 0) recordTransition(index, 'breakdown', bestBreakdown)
  }

  const dropStrengths: number[] = []
  const breakdownStrengths: number[] = []
  for (const event of events) {
    if (useV19) curve[event.peakIndex].role = event.role
    if (event.role === 'drop') dropStrengths.push(event.strength)
    else breakdownStrengths.push(event.strength)
  }
  const strongestDrop = dropStrengths.length > 0 ? Math.max(...dropStrengths) : 0
  const strongestBreakdown = breakdownStrengths.length > 0 ? Math.max(...breakdownStrengths) : 0
  const topDrops = [...dropStrengths].sort((left, right) => right - left).slice(0, 3)
  const topBreakdowns = [...breakdownStrengths].sort((left, right) => right - left).slice(0, 3)
  const dropScore = clampEnergyScore(strongestDrop * 2.4 + meanNumbers(topDrops) * 0.8)
  const breakdownScore = clampEnergyScore(
    strongestBreakdown * 2.4 + meanNumbers(topBreakdowns) * 0.8
  )
  const dynamicWeight = Math.min(1, rangeScore / 70)
  const continuityContribution = useV19
    ? measureHeldEnergy(validSegments, scores, coreStart, coreEnd) * 0.3
    : legacySlopeContribution(scores)
  const drivingWithCoverage = (coverage: number) =>
    clampEnergyScore(sustainedScore * 0.35 + coverage * 0.35 + continuityContribution)
  const drivingScore = drivingWithCoverage(highEnergyCoverageScore)
  const structureEvidenceScore = clampEnergyScore(meanNumbers(evidenceStrengths) * 2.5)
  const representativeScore = adaptiveIntroOutro
    ? clampEnergyScore(
        coreMedian * (0.39 - dynamicWeight * 0.13) +
          upperMean * (0.37 + dynamicWeight * 0.15) +
          sustainedScore * 0.24 +
          Math.min(5, coverageForTotal * 0.05)
      )
    : clampEnergyScore(
        coreMedian * (0.42 - dynamicWeight * 0.12) +
          upperMean * (0.34 + dynamicWeight * 0.18) +
          sustainedScore * 0.24 +
          Math.min(12, coverageForTotal * 0.08)
      )
  const confidence = clampEnergyScore(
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
    coreStart,
    coreEnd,
    energyCurve: curve
  }
}

export const buildSongEnergyTemporalSegments = (params: {
  modelScores: readonly number[]
  patchStarts: readonly number[]
  frameRms: ArrayLike<number>
  frameFlux: ArrayLike<number>
  lowBandRatios: ArrayLike<number>
  bpm?: number
  firstBeatMs?: number
  beatLines?: readonly SongEnergyBeatLine[]
  frameIntervalSec?: number
  patchFrameCount?: number
}) => {
  if (params.modelScores.length <= 0 || params.modelScores.length !== params.patchStarts.length) {
    return []
  }
  const frameIntervalSec = params.frameIntervalSec ?? DEFAULT_SONG_ENERGY_FRAME_SECONDS
  const patchFrameCount = params.patchFrameCount ?? DEFAULT_PATCH_FRAME_COUNT
  const durationSeconds = params.frameRms.length * frameIntervalSec
  const bpm = Number(params.bpm)
  const segmentSeconds =
    Number.isFinite(bpm) && bpm > 0
      ? Math.max(MIN_SEGMENT_SECONDS, Math.min(MAX_SEGMENT_SECONDS, (16 * 60) / bpm))
      : SEGMENT_SECONDS
  const firstBeatSeconds = Math.max(0, Number(params.firstBeatMs || 0) / 1000)
  const segmentStart = firstBeatSeconds > 0.5 ? 0 : firstBeatSeconds

  const allRms = sliceNumbers(params.frameRms, 0, params.frameRms.length)
  const allFlux = sliceNumbers(params.frameFlux, 0, params.frameFlux.length)
  const allLow = sliceNumbers(params.lowBandRatios, 0, params.lowBandRatios.length)
  const bounds = (values: readonly number[], low: number, high: number) => {
    const sorted = sortedFiniteNumbers(values)
    const floor = percentileOfSortedNumbers(sorted, low)
    return [floor, Math.max(floor + 1e-5, percentileOfSortedNumbers(sorted, high))] as const
  }
  const [rmsLow, rmsHigh] = bounds(allRms, 0.1, 0.9)
  const [fluxLow, fluxHigh] = bounds(allFlux, 0.2, 0.9)
  const [lowBandLow, lowBandHigh] = bounds(allLow, 0.2, 0.85)
  const segments: SongEnergyTemporalSegment[] = []

  const appendSegment = (startSeconds: number, endSeconds: number) => {
    const modelValues: number[] = []
    for (let index = 0; index < params.patchStarts.length; index += 1) {
      const patchCenterSeconds =
        params.patchStarts[index] * frameIntervalSec + (patchFrameCount * frameIntervalSec) / 2
      if (patchCenterSeconds >= startSeconds && patchCenterSeconds < endSeconds) {
        modelValues.push(params.modelScores[index])
      }
    }
    const firstFrame = Math.max(0, Math.floor(startSeconds / frameIntervalSec))
    const lastFrame = Math.min(
      params.frameRms.length,
      Math.max(firstFrame + 1, Math.ceil(endSeconds / frameIntervalSec))
    )
    const rmsValues = allRms.slice(firstFrame, lastFrame)
    const fluxValues = allFlux.slice(firstFrame, lastFrame)
    const lowBandValues = allLow.slice(firstFrame, lastFrame)
    if (modelValues.length <= 0 || rmsValues.length <= 0) return
    const localRms = meanNumbers(rmsValues)
    const localFlux = percentileNumber(fluxValues, 0.8)
    const localLowBand = meanNumbers(lowBandValues)
    segments.push({
      startSeconds,
      endSeconds,
      modelScore: meanNumbers(modelValues),
      activityScore: clampEnergyScore(((localRms - rmsLow) / (rmsHigh - rmsLow)) * 100),
      rhythmicScore: clampEnergyScore(((localFlux - fluxLow) / (fluxHigh - fluxLow)) * 100),
      lowFrequencyScore: clampEnergyScore(
        ((localLowBand - lowBandLow) / (lowBandHigh - lowBandLow)) * 100
      )
    })
  }

  const beatLines = params.beatLines
  if (beatLines && beatLines.length >= 2) {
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
