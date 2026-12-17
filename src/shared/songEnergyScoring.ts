import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  CURRENT_SONG_GROOVE_ALGORITHM_VERSION,
  SONG_ENERGY_AROUSAL_MAX,
  SONG_ENERGY_AROUSAL_MIN,
  SONG_ENERGY_MODELS,
  type SongEnergyAnalysisV5,
  type SongEnergyScorePayload
} from './songEnergy'
import {
  buildSongEnergyBeatValues,
  buildSongEnergyBeatValuesFromLines,
  resolveSongEnergyBeatTimeline,
  type SongEnergyBeatTimeline
} from './songEnergyBeatGrid'
import {
  SONG_GROOVE_WINDOW_BEATS,
  buildAlignedSongGrooveBeats,
  buildGroovePcenSpectrum,
  measureSongGroovePattern,
  prepareConditionalKickPatternFromEnvelope,
  scoreKickDriveFromEnvelope,
  scoreWeakKickGrooveFromPattern,
  summarizeAlignedSongGroove,
  type SongEnergyKickDrive,
  type SongEnergyKickPowerEnvelope,
  type SongEnergyMelSpectrum
} from './songEnergyRhythm'
import {
  DEFAULT_PATCH_FRAME_COUNT,
  DEFAULT_PATCH_HOP_FRAMES,
  clampEnergyScore,
  clampUnit,
  getSustainedWindowPatches,
  meanNumbers,
  percentileNumber,
  saturateCurve,
  sliceNumbers,
  summarizeBeatPhraseTransitions,
  summarizeSongEnergyPredictions,
  summarizeSongEnergyTemporalSegments,
  topTailMean,
  type SongEnergyTemporalSegment
} from './songEnergyTemporal'

const RHYTHMIC_FLUX_REFERENCE = 0.1

export type SongEnergyModelResult = SongEnergyScorePayload & {
  analysis: SongEnergyAnalysisV5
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

/**
 * 跨端可序列化的标准化多频段与心理声学张力特征序列。
 * 零 Node / Electron / Worker / ONNX 依赖，可直接由桌面端 32 kHz STFT、移动端原生解码或外部 DJ 多频包络喂入。
 */
export type SongEnergyFeatureSequence = {
  durationSec: number
  frameIntervalSec: number
  frameCount: number
  frameRms: ArrayLike<number>
  kWeightedRms: ArrayLike<number>
  spectralFullness: ArrayLike<number>
  lowBandRatios: ArrayLike<number>
  presenceLevel: ArrayLike<number>
  airLevel: ArrayLike<number>
  onsetFlux: ArrayLike<number>
  highBandFlux: ArrayLike<number>
  roughness: ArrayLike<number>
  activePatchStarts?: readonly number[]
  melFrames?: ArrayLike<number>
  melBandCount?: number
  kickEnvelope?: SongEnergyKickPowerEnvelope
}

export type ScoreSongEnergyOptions = {
  version?: 12 | 14 | 15 | 16 | typeof CURRENT_SONG_ENERGY_ALGORITHM_VERSION
  interpolateCoverage?: boolean
  onLowFrequencyEvidence?: (frameRatios: readonly number[], score: number) => void
  onKickDriveEvidence?: (drive: SongEnergyKickDrive) => void
  onScoreContributions?: (contributions: SongEnergyScoreContributions) => void
  onShortClipEvidence?: (evidence: ShortClipEnergyEvidence) => void
}

export const scoreSongEnergyLowFrequency = (frameRatios: ArrayLike<number>) =>
  clampEnergyScore(percentileNumber(sliceNumbers(frameRatios, 0, frameRatios.length), 0.6) * 135)

export const normalizeRhythmicFluxScore = (value: unknown) => {
  const flux = Number(value)
  if (!Number.isFinite(flux) || flux <= 0) return 0
  return clampEnergyScore((1 - Math.exp(-flux / RHYTHMIC_FLUX_REFERENCE)) * 100)
}

export const getSongDanceabilityBpmFit = (bpm?: number) => {
  const bpmValue = Number(bpm)
  return Number.isFinite(bpmValue) && bpmValue > 0
    ? clampEnergyScore(
        bpmValue >= 85 && bpmValue <= 175
          ? 100
          : bpmValue < 85
            ? 55 + ((bpmValue - 60) / 25) * 45
            : 100 - ((bpmValue - 175) / 35) * 45
      )
    : 50
}

export const getOctaveAwareDanceabilityBpmFit = (bpm?: number) => {
  if (bpm === undefined || !Number.isFinite(bpm) || bpm <= 0) return getSongDanceabilityBpmFit(bpm)
  return Math.max(...[bpm / 2, bpm, bpm * 2].map(getSongDanceabilityBpmFit))
}

export const scoreSongDanceability = (
  bpmFit: number,
  rhythmicScore: number,
  activeRatio: number,
  phraseStability: number
) =>
  clampEnergyScore(
    bpmFit * 0.25 + rhythmicScore * 0.4 + activeRatio * 100 * 0.2 + phraseStability * 0.15
  )

const buildFallbackMelFromBands = (features: SongEnergyFeatureSequence): SongEnergyMelSpectrum => {
  const melBandCount = 12
  const frames = new Float32Array(features.frameCount * melBandCount)
  for (let f = 0; f < features.frameCount; f += 1) {
    const rmsLog = Math.log10(1 + 250 * Math.max(0, Number(features.frameRms[f]) || 0))
    const low = Math.max(0, Number(features.lowBandRatios[f]) || 0) * rmsLog * 3
    const pres = Math.max(0, Number(features.presenceLevel[f]) || 0)
    const air = Math.max(0, Number(features.airLevel[f]) || 0)
    const off = f * melBandCount
    frames[off] = low
    for (let b = 1; b < 6; b += 1) frames[off + b] = pres
    for (let b = 6; b < melBandCount; b += 1) frames[off + b] = air
  }
  return {
    frames,
    frameCount: features.frameCount,
    melBandCount,
    frameIntervalSec: features.frameIntervalSec
  }
}

const buildFallbackKickEnvelope = (
  features: SongEnergyFeatureSequence
): SongEnergyKickPowerEnvelope => {
  const frameMs = features.frameIntervalSec * 1000
  const low = new Float64Array(features.frameCount + 1)
  const wide = new Float64Array(features.frameCount + 1)
  for (let f = 0; f < features.frameCount; f += 1) {
    const rms = Math.max(0, Number(features.frameRms[f]) || 0)
    const widePower = rms * rms
    const lowShare = clampUnit(Number(features.lowBandRatios[f]) || 0, 0, 1)
    low[f + 1] = low[f] + widePower * lowShare
    wide[f + 1] = wide[f] + widePower
  }
  return { frameMs, lowCumulativePower: low, wideCumulativePower: wide }
}

const collectActivePatchesFromRms = (
  frameRms: ArrayLike<number>,
  patchFrameCount = DEFAULT_PATCH_FRAME_COUNT,
  patchHopFrames = DEFAULT_PATCH_HOP_FRAMES
): number[] => {
  const starts: number[] = []
  for (let start = 0; start + patchFrameCount <= frameRms.length; start += patchHopFrames) {
    let sqSum = 0
    for (let i = start; i < start + patchFrameCount; i += 1) {
      const r = Number(frameRms[i]) || 0
      sqSum += r * r
    }
    if (Math.sqrt(sqSum / patchFrameCount) >= 0.001) starts.push(start)
  }
  return starts
}

type EvaluatedPsychoacousticWindow = SongEnergyTemporalSegment & {
  highAirScore: number
  tensionScore: number
  grooveLocal: number
  kickLocal: number
}

const evaluatePsychoacousticWindow = (params: {
  features: SongEnergyFeatureSequence
  startSec: number
  endSec: number
  beatStartIdx: number
  beatEndIdx: number
  kickByBeatIndex: ReadonlyMap<number, number>
  fallbackKickScore: number
  grooveByBeatWindow: ReadonlyMap<number, number>
  fallbackGrooveScore?: number
}): EvaluatedPsychoacousticWindow | null => {
  const { features, startSec, endSec } = params
  const f0 = Math.max(0, Math.floor(startSec / features.frameIntervalSec))
  const f1 = Math.min(
    features.frameCount,
    Math.max(f0 + 1, Math.ceil(endSec / features.frameIntervalSec))
  )
  if (f1 - f0 < 6) return null
  const rmsSlice = sliceNumbers(features.frameRms, f0, f1)
  if (meanNumbers(rmsSlice) < 0.0008) return null

  const kSlice = sliceNumbers(features.kWeightedRms, f0, f1)
  const fullSlice = sliceNumbers(features.spectralFullness, f0, f1)
  const fluxSlice = sliceNumbers(features.onsetFlux, f0, f1)
  const hiFluxSlice = sliceNumbers(features.highBandFlux, f0, f1)
  const airSlice = sliceNumbers(features.airLevel, f0, f1)
  const presSlice = sliceNumbers(features.presenceLevel, f0, f1)
  const roughSlice = sliceNumbers(features.roughness, f0, f1)

  const kMean = meanNumbers(kSlice)
  const kStd = Math.sqrt(meanNumbers(kSlice.map((v) => (v - kMean) ** 2)))
  const envMod = kMean > 1e-4 ? kStd / kMean : 0

  const kLoud = 100 * saturateCurve(Math.max(0, kMean - 0.012), 0.088)
  const fullness = 100 * saturateCurve(Math.max(0, percentileNumber(fullSlice, 0.7) - 0.28), 1.05)
  const bodyActivity = 0.58 * kLoud + 0.42 * fullness

  const fluxScore = 100 * saturateCurve(Math.max(0, topTailMean(fluxSlice, 0.88) - 0.03), 0.24)
  const hiAirScore =
    100 *
    (0.55 * saturateCurve(Math.max(0, topTailMean(hiFluxSlice, 0.9) - 0.03), 0.28) +
      0.45 * saturateCurve(Math.max(0, topTailMean(airSlice, 0.75) - 0.1), 1.75))
  const modScore = 100 * saturateCurve(Math.max(0, envMod - 0.12), 0.34)
  const transientDrive = 0.46 * fluxScore + 0.36 * hiAirScore + 0.18 * modScore

  const roughScore =
    100 * saturateCurve(Math.max(0, percentileNumber(roughSlice, 0.75) - 0.06), 0.44)
  const presScore = 100 * saturateCurve(Math.max(0, percentileNumber(presSlice, 0.75) - 0.35), 1.35)
  const tensionScore = 0.6 * roughScore + 0.4 * presScore

  const localKicks: number[] = []
  for (let bi = params.beatStartIdx; bi < params.beatEndIdx; bi += 1) {
    const ks = params.kickByBeatIndex.get(bi)
    if (ks !== undefined) localKicks.push(ks)
  }
  const kickLocal = localKicks.length > 0 ? meanNumbers(localKicks) : params.fallbackKickScore
  const grooveLocal =
    params.grooveByBeatWindow.get(params.beatStartIdx - (params.beatStartIdx % 16)) ??
    params.fallbackGrooveScore ??
    clampUnit(0.55 * fluxScore + 0.45 * modScore, 0, 100) * 0.75

  const clubDrive = 0.4 * kickLocal + 0.34 * grooveLocal + 0.26 * hiAirScore
  const bandDrive = 0.54 * tensionScore + 0.46 * transientDrive
  const primaryDrive = Math.max(clubDrive, bandDrive)
  const synergyBonus = Math.min(clubDrive, bandDrive)

  const motionEvidence = Math.max(transientDrive, clubDrive * 0.9, roughScore * 0.85)
  const dynamicGate = clampUnit(0.16 + 0.84 * saturateCurve(Math.max(0, motionEvidence - 8), 26))
  const gatedActivity = bodyActivity * dynamicGate

  const rawPsycho =
    0.31 * gatedActivity + 0.24 * transientDrive + 0.28 * primaryDrive + 0.17 * synergyBonus
  const psychoScore =
    motionEvidence < 3 && bodyActivity < 15 ? rawPsycho : clampUnit(10 + 0.9 * rawPsycho, 0, 100)

  return {
    startSeconds: startSec,
    endSeconds: endSec,
    modelScore: psychoScore,
    activityScore: bodyActivity,
    rhythmicScore: clampUnit(0.66 * fluxScore + 0.34 * hiAirScore, 0, 100),
    lowFrequencyScore: kickLocal,
    directPsychoacoustic: true,
    highAirScore: hiAirScore,
    tensionScore,
    grooveLocal,
    kickLocal
  }
}

/**
 * 纯评分核心入口：输入标准化时序特征帧 + 拍格时间线，输出完整曲目能量分析结果。
 */
export const scoreSongEnergyFeatures = (
  features: SongEnergyFeatureSequence,
  timelineInput: SongEnergyBeatTimeline,
  options: ScoreSongEnergyOptions = {}
): SongEnergyModelResult | null => {
  const version = options.version ?? CURRENT_SONG_ENERGY_ALGORITHM_VERSION
  if (!Number.isFinite(features.durationSec) || features.durationSec < 3 || features.frameCount < 8)
    return null

  const timeline = resolveSongEnergyBeatTimeline(
    timelineInput,
    features.durationSec,
    version === 12
  )
  if (!timeline) return null

  const patchStarts =
    features.activePatchStarts && features.activePatchStarts.length > 0
      ? features.activePatchStarts
      : collectActivePatchesFromRms(features.frameRms)
  if (patchStarts.length <= 0) return null

  const mel: SongEnergyMelSpectrum = features.melFrames
    ? {
        frames: features.melFrames,
        frameCount: features.frameCount,
        melBandCount: features.melBandCount,
        frameIntervalSec: features.frameIntervalSec
      }
    : buildFallbackMelFromBands(features)

  const kickEnvelope = features.kickEnvelope ?? buildFallbackKickEnvelope(features)
  const { beatTimes, beatLines, effectiveBpm } = timeline

  let kickDriveScore: number | undefined
  let grooveScore: number | undefined
  const kickByBeatIndex = new Map<number, number>()
  const grooveByBeatWindow = new Map<number, number>()

  if (version !== 12) {
    const aligned =
      beatTimes.length > SONG_GROOVE_WINDOW_BEATS
        ? buildAlignedSongGrooveBeats(mel, beatTimes)
        : null
    grooveScore = aligned ? summarizeAlignedSongGroove(aligned) : undefined
    if (aligned) {
      const pcenCells = buildAlignedSongGrooveBeats(
        buildGroovePcenSpectrum(mel),
        aligned.beatTimes
      ).cells
      for (
        let idx = 0;
        idx + SONG_GROOVE_WINDOW_BEATS <= aligned.cells.length;
        idx += SONG_GROOVE_WINDOW_BEATS
      ) {
        const g1 =
          measureSongGroovePattern(aligned.cells.slice(idx, idx + SONG_GROOVE_WINDOW_BEATS))
            ?.regularity ?? 0
        const g2 =
          measureSongGroovePattern(pcenCells.slice(idx, idx + SONG_GROOVE_WINDOW_BEATS))
            ?.regularity ?? g1
        grooveByBeatWindow.set(idx, clampUnit(((g1 + g2) / 2) * 1.1) * 100)
      }
    }

    let kick: SongEnergyKickDrive | null
    let patternIndices: Map<number, number> | null
    if (version === 14) {
      kick = scoreKickDriveFromEnvelope(beatTimes, kickEnvelope)
      patternIndices = new Map(beatTimes.map((t, i) => [t, i]))
    } else {
      const pattern = prepareConditionalKickPatternFromEnvelope(kickEnvelope, beatTimes)
      patternIndices = pattern?.indices ?? null
      kick =
        version >= 16 && pattern && aligned
          ? scoreWeakKickGrooveFromPattern(pattern, mel, aligned.beatTimes, aligned.cells)
          : (pattern?.relaxed ?? null)
    }
    kickDriveScore = kick?.score ?? 0
    if (kick && patternIndices) {
      for (const b of kick.beats) {
        const bi = patternIndices.get(b.timeSeconds)
        if (bi !== undefined) kickByBeatIndex.set(bi, clampUnit(b.score, 0, 100))
      }
    }
    if (kick) options.onKickDriveEvidence?.(kick)
  }

  const allLowRatios = sliceNumbers(features.lowBandRatios, 0, features.lowBandRatios.length)
  const lowFrequencyScore = kickDriveScore ?? scoreSongEnergyLowFrequency(allLowRatios)
  options.onLowFrequencyEvidence?.(allLowRatios, lowFrequencyScore)

  const patchWindows: EvaluatedPsychoacousticWindow[] = []
  const patchDurationSec = DEFAULT_PATCH_FRAME_COUNT * features.frameIntervalSec
  for (const patchStart of patchStarts) {
    const startSec = patchStart * features.frameIntervalSec
    const endSec = Math.min(features.durationSec, startSec + patchDurationSec)
    let b0 = 0
    while (b0 < beatTimes.length && beatTimes[b0] < startSec) b0 += 1
    let b1 = b0
    while (b1 < beatTimes.length && beatTimes[b1] < endSec) b1 += 1
    const evaluated = evaluatePsychoacousticWindow({
      features,
      startSec,
      endSec,
      beatStartIdx: b0,
      beatEndIdx: Math.max(b0 + 1, b1),
      kickByBeatIndex,
      fallbackKickScore: version === 12 ? lowFrequencyScore * 0.5 : (kickDriveScore ?? 0),
      grooveByBeatWindow,
      fallbackGrooveScore: grooveScore
    })
    if (evaluated) patchWindows.push(evaluated)
  }
  if (patchWindows.length <= 0) return null

  const patchScores = patchWindows.map((w) => clampEnergyScore(w.modelScore))
  const windowPatches = getSustainedWindowPatches(features.frameIntervalSec)
  const possiblePatches = Math.max(
    1,
    1 + Math.floor((features.frameCount - DEFAULT_PATCH_FRAME_COUNT) / DEFAULT_PATCH_HOP_FRAMES)
  )
  const effectiveWindowPatches = Math.min(windowPatches, possiblePatches)
  const patchArousals = patchScores.map(
    (s) => SONG_ENERGY_AROUSAL_MIN + (s / 100) * (SONG_ENERGY_AROUSAL_MAX - SONG_ENERGY_AROUSAL_MIN)
  )
  const basePredictionSummary = summarizeSongEnergyPredictions({
    deam: patchArousals,
    emomusic: patchArousals,
    patchStarts: patchStarts.slice(0, patchArousals.length),
    effectiveWindowPatches
  })
  if (!basePredictionSummary) return null

  const evaluatedSegments: EvaluatedPsychoacousticWindow[] = []
  const pushSegment = (startSec: number, endSec: number, b0: number, b1: number) => {
    const w = evaluatePsychoacousticWindow({
      features,
      startSec,
      endSec,
      beatStartIdx: b0,
      beatEndIdx: Math.max(b0 + 1, b1),
      kickByBeatIndex,
      fallbackKickScore: version === 12 ? lowFrequencyScore * 0.5 : (kickDriveScore ?? 0),
      grooveByBeatWindow,
      fallbackGrooveScore: grooveScore
    })
    if (w) evaluatedSegments.push(w)
  }

  if (beatLines && beatLines.length >= 17) {
    for (let bi = 0; bi + 1 < beatLines.length; bi += 16) {
      const sSec = bi === 0 ? 0 : beatLines[bi].sec
      const eIdx = Math.min(beatLines.length - 1, bi + 16)
      const eSec = bi + 16 < beatLines.length ? beatLines[eIdx].sec : features.durationSec
      if (eSec - sSec >= 1.8) pushSegment(sSec, eSec, bi, eIdx)
    }
  } else if (beatTimes.length >= 17) {
    for (let bi = 0; bi + 1 < beatTimes.length; bi += 16) {
      const sSec = bi === 0 ? 0 : beatTimes[bi]
      const eIdx = Math.min(beatTimes.length - 1, bi + 16)
      const eSec = bi + 16 < beatTimes.length ? beatTimes[eIdx] : features.durationSec
      if (eSec - sSec >= 1.8) pushSegment(sSec, eSec, bi, eIdx)
    }
  } else {
    const step = Math.max(
      2.4,
      features.durationSec / Math.max(1, Math.round(features.durationSec / 2.8))
    )
    for (let s = 0; s + 1.4 <= features.durationSec; s += step) {
      pushSegment(s, Math.min(features.durationSec, s + step), 0, beatTimes.length)
    }
  }

  const adaptiveIntroOutro = version >= 17
  const temporal = summarizeSongEnergyTemporalSegments(
    evaluatedSegments,
    Boolean(options.interpolateCoverage),
    adaptiveIntroOutro
  )

  const beatValues =
    beatLines && beatLines.length >= 2
      ? buildSongEnergyBeatValuesFromLines({
          frameRms: features.frameRms,
          lowBandRatios: features.lowBandRatios,
          beatLines,
          frameIntervalSec: features.frameIntervalSec
        })
      : buildSongEnergyBeatValues({
          frameRms: features.frameRms,
          lowBandRatios: features.lowBandRatios,
          bpm: effectiveBpm,
          firstBeatMs: timeline.firstBeatMs,
          frameIntervalSec: features.frameIntervalSec
        })
  const phrase16 = beatValues
    ? summarizeBeatPhraseTransitions({ beatValues, phraseSize: 16 })
    : null
  const phraseStability = phrase16?.phraseStability ?? 50

  const coreSegs =
    temporal && evaluatedSegments.length > 0
      ? evaluatedSegments.slice(temporal.coreStart, temporal.coreEnd)
      : patchWindows

  const rhythmicScore = clampEnergyScore(meanNumbers(coreSegs.map((s) => s.rhythmicScore)))
  const coreKick =
    version === 12
      ? lowFrequencyScore
      : coreSegs.length > 0
        ? meanNumbers(coreSegs.map((s) => s.kickLocal))
        : (kickDriveScore ?? 0)
  const coreGroove =
    grooveScore !== undefined
      ? Math.max(grooveScore, clampEnergyScore(meanNumbers(coreSegs.map((s) => s.grooveLocal))))
      : clampEnergyScore(meanNumbers(coreSegs.map((s) => s.grooveLocal)))

  const bpmFit =
    version === 12
      ? getSongDanceabilityBpmFit(effectiveBpm)
      : getOctaveAwareDanceabilityBpmFit(effectiveBpm)
  const activeRatio =
    coreSegs.filter((s) => s.modelScore >= 28).length / Math.max(1, coreSegs.length)

  const danceabilityScore =
    version >= 17
      ? clampEnergyScore(
          bpmFit * 0.25 +
            rhythmicScore * 0.33 +
            coreGroove * 0.2 +
            activeRatio * 100 * 0.12 +
            phraseStability * 0.1
        )
      : scoreSongDanceability(bpmFit, rhythmicScore, activeRatio, phraseStability)

  const dropScore = temporal
    ? clampEnergyScore(temporal.dropScore * 0.8 + (phrase16?.dropScore ?? temporal.dropScore) * 0.2)
    : (phrase16?.dropScore ?? 0)
  const breakdownScore = temporal
    ? clampEnergyScore(
        temporal.breakdownScore * 0.8 + (phrase16?.breakdownScore ?? temporal.breakdownScore) * 0.2
      )
    : (phrase16?.breakdownScore ?? 0)

  const coverageForTotal =
    temporal?.coverageForTotal ?? (basePredictionSummary.sustainedScore >= 55 ? 80 : 0)
  const highEnergyCoverageScore =
    temporal?.highEnergyCoverageScore ?? clampEnergyScore(coverageForTotal)

  const dancefloorWithCoverage = (coverage: number) =>
    version >= 17
      ? clampEnergyScore(
          danceabilityScore * 0.36 +
            coreKick * 0.24 +
            coreGroove * 0.18 +
            rhythmicScore * 0.12 +
            dropScore * 0.05 +
            coverage * 0.05
        )
      : clampEnergyScore(
          clampEnergyScore(
            danceabilityScore * 0.5 +
              rhythmicScore * 0.2 +
              lowFrequencyScore * 0.2 +
              dropScore * 0.1
          ) *
            0.85 +
            dropScore * 0.1 +
            coverage * 0.05
        )

  const dancefloorScore = dancefloorWithCoverage(highEnergyCoverageScore)
  const dancefloorForTotal =
    options.interpolateCoverage && temporal
      ? dancefloorWithCoverage(temporal.coverageForTotal)
      : dancefloorScore

  const sustainedEnergy = temporal
    ? clampEnergyScore(temporal.sustainedScore * 0.65 + basePredictionSummary.sustainedScore * 0.35)
    : basePredictionSummary.sustainedScore
  const structuralScore = temporal?.representativeScore ?? sustainedEnergy

  const drivingScore =
    version >= 17
      ? clampEnergyScore((temporal?.drivingScore ?? sustainedEnergy) * 0.78 + coreGroove * 0.22)
      : (temporal?.drivingForTotal ?? dancefloorScore)

  const structural = structuralScore * (version >= 17 ? 0.36 : 0.42)
  const sustained = sustainedEnergy * (version >= 17 ? 0.2 : 0.28)
  const dancefloor = dancefloorForTotal * (version >= 17 ? 0.22 : 0.2)
  const rhythmic = rhythmicScore * (version >= 17 ? 0.1 : 0.05)
  const driving = drivingScore * (version >= 17 ? 0.12 : 0.05)
  const unroundedScore = structural + sustained + dancefloor + rhythmic + driving
  const combinedScore = clampEnergyScore(unroundedScore)

  options.onScoreContributions?.({ structural, sustained, dancefloor, rhythmic, driving })
  const allFrameRms = sliceNumbers(features.frameRms, 0, features.frameRms.length)
  options.onShortClipEvidence?.({
    unroundedScore,
    frameRms: allFrameRms,
    possiblePatches,
    activePatches: patchStarts.length,
    windowPatches,
    typicalScore: Math.min(basePredictionSummary.averageScore, basePredictionSummary.medianScore)
  })

  const durationConfidence = Math.min(100, (features.durationSec / 36) * 72 + 28)
  const combinedConfidence = clampEnergyScore(
    durationConfidence * 0.52 +
      basePredictionSummary.confidence * 0.2 +
      activeRatio * 100 * 0.16 +
      (temporal?.confidence ?? 50) * 0.12 -
      Math.max(0, 35 - danceabilityScore) * 0.12
  )

  const enrichedAnalysis: SongEnergyAnalysisV5 = {
    ...basePredictionSummary,
    version,
    model: SONG_ENERGY_MODELS[version],
    sustainedScore: combinedScore,
    confidence: combinedConfidence,
    danceabilityScore,
    dancefloorScore,
    dropScore,
    breakdownScore,
    rhythmicScore,
    ...(version >= 14 ? { grooveAlgorithmVersion: CURRENT_SONG_GROOVE_ALGORITHM_VERSION } : {}),
    ...(grooveScore === undefined ? {} : { grooveScore }),
    ...(temporal
      ? {
          peakScore: clampEnergyScore(
            basePredictionSummary.peakScore * 0.4 + temporal.peakScore * 0.6
          ),
          rangeScore: clampEnergyScore(
            basePredictionSummary.rangeScore * 0.35 + temporal.rangeScore * 0.65
          ),
          mainSectionScore: clampEnergyScore(temporal.mainSectionScore),
          highEnergyCoverageScore: temporal.highEnergyCoverageScore,
          dropCount: temporal.dropCount,
          breakdownCount: temporal.breakdownCount,
          drivingScore,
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
