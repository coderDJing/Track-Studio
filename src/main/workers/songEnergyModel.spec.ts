import { describe, expect, it, vi } from 'vitest'
import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  buildSongEnergyScoreFromArousal,
  hasCurrentSongEnergyAnalysis,
  hasUsableSongEnergyAnalysis,
  normalizeSongEnergyAnalysis
} from '../../shared/songEnergy'
import {
  aggregateSongArousal,
  analyzeSongEnergyV12ForBenchmark,
  analyzeSongEnergyV14ForBenchmark,
  analyzeSongEnergyV15ForBenchmark,
  analyzeSongEnergyV18ForBenchmark,
  analyzeSongEnergyWithModel,
  buildSongEnergyBeatLinesFromMap,
  buildSongEnergyMelFrames,
  buildSongEnergyBeatValuesFromLines,
  buildSongEnergyTemporalSegments,
  getSongDanceabilityBpmFit,
  scoreSongDanceability,
  normalizeRhythmicFluxScore,
  normalizeSongEnergyBeatGrid,
  resolveSongEnergyMapBpm,
  summarizeSongEnergyPredictions,
  summarizeSongEnergyTemporalSegments,
  SONG_ENERGY_ANALYSIS_SAMPLE_RATE,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from './songEnergyModel'
import { createSongBeatGridMapV2FromClips } from '../../shared/songBeatGridMapV2'
import { buildFixedSongEnergyBeatTimes } from './songEnergyBeatGrid'
import { analyzeSongEnergyKickDrive } from './songEnergyKickDrive'

const buildSineWave = (seconds: number, frequency = 440) => {
  const sampleCount = Math.floor(SONG_ENERGY_MODEL_SAMPLE_RATE * seconds)
  return Float32Array.from(
    { length: sampleCount },
    (_, index) => 0.2 * Math.sin((2 * Math.PI * frequency * index) / SONG_ENERGY_MODEL_SAMPLE_RATE)
  )
}

describe('songEnergyModel', () => {
  it('preserves the v13 single-tempo fit for offline comparisons', () => {
    expect([70, 140, 210, undefined].map(getSongDanceabilityBpmFit)).toEqual([73, 100, 55, 50])
    expect(scoreSongDanceability(getSongDanceabilityBpmFit(70), 70, 0.5, 80)).toBe(68)
    expect(scoreSongDanceability(getSongDanceabilityBpmFit(140), 70, 0.5, 80)).toBe(75)
  })

  it('maps the DEAM 1-9 arousal range to the persisted 0-100 range', () => {
    expect(buildSongEnergyScoreFromArousal(1)).toEqual({
      energyScore: 0,
      energyAlgorithmVersion: CURRENT_SONG_ENERGY_ALGORITHM_VERSION
    })
    expect(buildSongEnergyScoreFromArousal(5)?.energyScore).toBe(50)
    expect(buildSongEnergyScoreFromArousal(9)?.energyScore).toBe(100)
  })

  it('uses the median patch arousal as the representative whole-song value', () => {
    expect(aggregateSongArousal([8, 3, 5])).toBe(5)
    expect(aggregateSongArousal([3, 5, 7, 9])).toBe(6)
    expect(aggregateSongArousal([Number.NaN])).toBeNull()
  })

  it('uses a sustained high-energy window and reports ensemble diagnostics', () => {
    const low = Array.from({ length: 12 }, () => 3)
    const high = Array.from({ length: 18 }, () => 7)
    const deam = [...low, ...high, ...low]
    const emomusic = deam.map((value) => value - 0.4)
    const result = summarizeSongEnergyPredictions({
      deam,
      emomusic,
      patchStarts: deam.map((_, index) => index * 93)
    })
    expect(result?.sustainedScore).toBeGreaterThan(result?.medianScore ?? 100)
    expect(result?.peakScore).toBeGreaterThanOrEqual(result?.sustainedScore ?? 100)
    expect(result?.rangeScore).toBeGreaterThan(0)
    expect(result?.confidence).toBeGreaterThan(50)
  })

  it('keeps a single loud patch after a gap from winning the sustained window', () => {
    const values = [...Array.from({ length: 20 }, () => 5), 9]
    const result = summarizeSongEnergyPredictions({
      deam: values,
      emomusic: values,
      patchStarts: [...Array.from({ length: 20 }, (_, index) => index * 93), 30 * 93]
    })
    expect(result?.sustainedScore).toBe(50)
    expect(result?.medianScore).toBe(50)
    expect(
      summarizeSongEnergyPredictions({ deam: [9], emomusic: [9], patchStarts: [0] })?.sustainedScore
    ).toBe(6)
  })

  it('normalizes diagnostics', () => {
    const analysis = normalizeSongEnergyAnalysis({
      version: 5,
      model: 'musicnn-deam-emomusic',
      sustainedScore: 72,
      averageScore: 65,
      medianScore: 66,
      peakScore: 80,
      rangeScore: 35,
      confidence: 88,
      patchCount: 12
    })
    expect(analysis?.sustainedScore).toBe(72)
  })

  it.each([11, 12, 13])(
    'preserves v%i structural diagnostics and the compact energy curve',
    (version) => {
      const analysis = normalizeSongEnergyAnalysis({
        version,
        model: `musicnn-deam-emomusic-structure-v${version}`,
        sustainedScore: 72,
        averageScore: 65,
        medianScore: 66,
        peakScore: 80,
        rangeScore: 35,
        confidence: 88,
        patchCount: 12,
        drivingScore: 74,
        energyCurve: [{ timeMs: 12000, score: 76, role: 'high' }]
      })
      expect(analysis?.version).toBe(version)
      expect(analysis?.drivingScore).toBe(74)
      expect(analysis?.energyCurve?.[0]?.role).toBe('high')
    }
  )

  it('projects a negative beat anchor onto the first non-negative beat', () => {
    expect(normalizeSongEnergyBeatGrid(125, -2)).toEqual({
      bpm: 125,
      firstBeatMs: 478
    })
    expect(normalizeSongEnergyBeatGrid(125, 48.113)).toEqual({
      bpm: 125,
      firstBeatMs: 48.113
    })
    expect(normalizeSongEnergyBeatGrid(0, -2)).toBeNull()
    expect(normalizeSongEnergyBeatGrid(125, undefined)).toBeNull()
  })

  it('keeps rhythmic flux scores monotonic without saturating ordinary dance music', () => {
    const observedTrackScore = normalizeRhythmicFluxScore(0.130785086)
    expect(observedTrackScore).toBeGreaterThan(65)
    expect(observedTrackScore).toBeLessThan(85)
    expect(normalizeRhythmicFluxScore(0)).toBe(0)
    expect(normalizeRhythmicFluxScore(0.3)).toBeGreaterThan(observedTrackScore)
    expect(normalizeRhythmicFluxScore(0.3)).toBeLessThan(100)
  })

  it('creates finite MusiCNN mel frames', () => {
    const result = buildSongEnergyMelFrames(buildSineWave(3))
    expect(result.frameCount).toBeGreaterThanOrEqual(187)
    expect(result.frames.length).toBe(result.frameCount * 96)
    expect(Array.from(result.frames).every(Number.isFinite)).toBe(true)
  })

  it('keeps a long intro and outro from dominating the main-section energy', () => {
    const values = [18, 22, 28, 38, 78, 84, 82, 80, 76, 34, 20]
    const summary = summarizeSongEnergyTemporalSegments(
      values.map((modelScore, index) => ({
        startSeconds: index * 12,
        endSeconds: (index + 1) * 12,
        modelScore,
        activityScore: modelScore,
        rhythmicScore: modelScore,
        lowFrequencyScore: modelScore
      }))
    )
    expect(summary?.representativeScore).toBeGreaterThan(55)
    expect(summary?.mainSectionScore).toBeGreaterThan(55)
    expect(summary?.energyCurve.some((point) => point.role === 'high')).toBe(true)
  })

  it('counts a consistently high-energy main section as fully covered', () => {
    const summary = summarizeSongEnergyTemporalSegments(
      Array.from({ length: 12 }, (_, index) => ({
        startSeconds: index * 8,
        endSeconds: (index + 1) * 8,
        modelScore: 80,
        activityScore: 80,
        rhythmicScore: 80,
        lowFrequencyScore: 80
      }))
    )
    expect(summary?.highEnergyCoverageScore).toBe(100)
    expect(summary?.drivingScore).toBe(63)
  })

  it('measures high-energy coverage by duration for unequal segment lengths', () => {
    const summary = summarizeSongEnergyTemporalSegments(
      [
        { startSeconds: 0, endSeconds: 8, score: 80 },
        { startSeconds: 8, endSeconds: 20, score: 40 }
      ].map(({ startSeconds, endSeconds, score }) => ({
        startSeconds,
        endSeconds,
        modelScore: score,
        activityScore: score,
        rhythmicScore: score,
        lowFrequencyScore: score
      }))
    )
    expect(summary?.highEnergyCoverageScore).toBe(40)
  })

  it('keeps measured coverage separate from the total at the rounding boundary', () => {
    const summarize = (activityScore: number) =>
      summarizeSongEnergyTemporalSegments(
        [
          {
            startSeconds: 0,
            endSeconds: 8,
            modelScore: 55,
            activityScore,
            rhythmicScore: 55,
            lowFrequencyScore: 55
          }
        ],
        true
      )!
    const below = summarize(52.4)
    const above = summarize(52.6)
    expect([below.highEnergyCoverageScore, above.highEnergyCoverageScore]).toEqual([0, 100])
    expect(below.coverageForTotal).toBeCloseTo(48)
    expect(above.coverageForTotal).toBeCloseTo(52)
    expect(summarize(49).coverageForTotal).toBe(0)
    expect(summarize(61).coverageForTotal).toBe(100)
  })

  it('detects structural transitions without adding another model', () => {
    const values = [25, 28, 30, 76, 80, 78, 32, 26, 74, 79, 76, 30]
    const summary = summarizeSongEnergyTemporalSegments(
      values.map((modelScore, index) => ({
        startSeconds: index * 10,
        endSeconds: (index + 1) * 10,
        modelScore,
        activityScore: modelScore,
        rhythmicScore: modelScore,
        lowFrequencyScore: modelScore
      }))
    )
    expect(summary?.dropScore).toBeGreaterThan(30)
    expect(summary?.breakdownScore).toBeGreaterThan(30)
    expect(summary?.dropCount).toBeGreaterThanOrEqual(1)
    expect(summary?.breakdownCount).toBeGreaterThanOrEqual(1)
    expect(summary?.drivingScore).toBeGreaterThan(30)
  })

  it('runs the zero-training 32 kHz psychoacoustic & beat-grid engine locally', async () => {
    const sampleCount = Math.floor(SONG_ENERGY_ANALYSIS_SAMPLE_RATE * 3.1)
    const samples = Float32Array.from(
      { length: sampleCount },
      (_, index) => 0.2 * Math.sin((2 * Math.PI * 440 * index) / SONG_ENERGY_ANALYSIS_SAMPLE_RATE)
    )
    const result = await analyzeSongEnergyWithModel({
      pcmData: samples,
      sampleRate: SONG_ENERGY_ANALYSIS_SAMPLE_RATE,
      channels: 1,
      bpm: 120,
      firstBeatMs: 0
    })
    expect(result?.analysis.patchCount).toBeGreaterThan(0)
    expect(result?.energyAlgorithmVersion).toBe(19)
    expect(result?.analysis.model).toBe('psychoacoustic-beatgrid-v19')
    expect(normalizeSongEnergyAnalysis(result?.analysis)).toEqual(result?.analysis)
    expect(result?.analysis.grooveAlgorithmVersion).toBe(4)
    expect(result?.analysis.grooveScore).toBeUndefined()
    expect(result?.analysis.energyCurve?.length).toBeGreaterThan(0)
    expect(result?.analysis.dancefloorScore).toBeGreaterThanOrEqual(0)
    expect(result?.analysis.danceabilityScore).toBeGreaterThanOrEqual(0)
    expect(result?.energyScore).toBeGreaterThanOrEqual(0)
    expect(result?.energyScore).toBeLessThanOrEqual(100)
  })

  it('scores the same short recording consistently on 70 and 140 BPM grids', async () => {
    const input = {
      pcmData: buildSineWave(8.2, 60),
      sampleRate: SONG_ENERGY_MODEL_SAMPLE_RATE,
      channels: 1,
      firstBeatMs: 0
    }
    const [slow, fast, legacy] = await Promise.all([
      analyzeSongEnergyWithModel({ ...input, bpm: 70 }),
      analyzeSongEnergyWithModel({ ...input, bpm: 140 }),
      analyzeSongEnergyV12ForBenchmark({ ...input, bpm: 70 })
    ])
    expect(slow?.analysis.danceabilityScore).toEqual(expect.any(Number))
    expect(slow?.analysis.danceabilityScore).toBe(fast?.analysis.danceabilityScore)
    expect(slow!.analysis.danceabilityScore!).toBeGreaterThan(legacy!.analysis.danceabilityScore!)
  })

  it('uses the fixed-grid kick score in place of the v12 low-band score', async () => {
    const lowBand = vi.fn()
    const kickDrive = vi.fn()
    const grid = { bpm: 120, firstBeatMs: 900 }
    expect(buildFixedSongEnergyBeatTimes(grid, 2.4)).toEqual([0.9, 1.4, 1.9])
    const input = {
      pcmData: buildSineWave(8.2, 60),
      sampleRate: SONG_ENERGY_MODEL_SAMPLE_RATE,
      channels: 1,
      ...grid
    }
    const baseline = await analyzeSongEnergyV12ForBenchmark({
      ...input,
      onLowFrequencyEvidence: lowBand
    })
    const result = await analyzeSongEnergyWithModel({ ...input, onLowFrequencyEvidence: kickDrive })
    expect(baseline?.energyAlgorithmVersion).toBe(12)
    expect(lowBand).toHaveBeenCalledWith(expect.any(Array), expect.any(Number))
    expect(lowBand.mock.calls[0][1]).toBeGreaterThan(50)
    expect(kickDrive).toHaveBeenCalledWith(expect.any(Array), 0)
    expect(result?.analysis.dancefloorScore).toBeLessThan(baseline?.analysis.dancefloorScore ?? 0)
    expect(result?.analysis.energyCurve?.length).toBeGreaterThan(0)
  })

  it('relaxes recurring masked on-beat attacks and excludes repeated half-beat attacks in v15', async () => {
    const rate = SONG_ENERGY_MODEL_SAMPLE_RATE
    const samples = Float32Array.from({ length: 20 * rate }, (_, i) => {
      const beat = (2 * i) / rate
      const phase = beat % 1
      const attack =
        beat < 20 ? phase < 0.16 || (phase >= 0.38 && phase < 0.82) : phase >= 0.5 && phase < 0.65
      const amplitude = Math.floor(beat) % 2 === 1 && attack ? 0.8 : 0.01
      return amplitude * Math.sin((2 * Math.PI * 60 * i) / rate)
    })
    const times = buildFixedSongEnergyBeatTimes({ bpm: 120, firstBeatMs: 0 }, 20)
    const strict = analyzeSongEnergyKickDrive(samples, times)!
    const evidence = vi.fn()
    const input = {
      pcmData: samples,
      sampleRate: rate,
      channels: 1,
      bpm: 120,
      firstBeatMs: 0
    }
    const historical = await analyzeSongEnergyV14ForBenchmark(input)
    expect(normalizeSongEnergyAnalysis(historical?.analysis)?.version).toBe(14)
    expect(hasCurrentSongEnergyAnalysis(historical)).toBe(false)
    const result = await analyzeSongEnergyV15ForBenchmark({
      ...input,
      onKickDriveEvidence: evidence
    })
    expect(result?.energyAlgorithmVersion).toBe(15)
    expect(hasCurrentSongEnergyAnalysis(result)).toBe(false)
    expect(evidence).toHaveBeenCalledTimes(1)
    const drive: typeof strict = evidence.mock.calls[0][0]
    const scoreAt = (curve: typeof strict, t: number) =>
      curve.beats.find((b) => b.timeSeconds === t)!.score
    expect(scoreAt(drive, 4.5)).toBeGreaterThan(scoreAt(strict, 4.5) + 30)
    expect(scoreAt(drive, 14.5)).toBeCloseTo(scoreAt(strict, 14.5), 7)
  })

  it('uses the shared Groove grid to raise weak v15 kicks in a repeated multi-band pattern', async () => {
    const sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
    const samples = Float32Array.from({ length: 24 * sampleRate }, (_, i) => {
      const time = ((i / sampleRate) % 0.5) - 0.25
      if (time < 0 || time > 0.07) return 0
      return (
        Math.exp(-45 * time) *
        (Math.sin(time * 2 * Math.PI * 62) * 0.45 +
          Math.sin(time * 2 * Math.PI * 750) * 0.2 +
          Math.sin(time * 2 * Math.PI * 3200) * 0.15)
      )
    })
    const params = { pcmData: samples, sampleRate, channels: 1, bpm: 120, firstBeatMs: 0 }
    const previous = vi.fn()
    const current = vi.fn()
    const v15 = await analyzeSongEnergyV15ForBenchmark({ ...params, onKickDriveEvidence: previous })
    const currentResult = await analyzeSongEnergyWithModel({
      ...params,
      onKickDriveEvidence: current
    })
    const v18 = await analyzeSongEnergyV18ForBenchmark(params)
    expect(v18?.analysis.model).toBe('psychoacoustic-beatgrid-v18')
    expect(v18?.analysis.grooveAlgorithmVersion).toBe(3)
    expect(normalizeSongEnergyAnalysis(v18?.analysis)).toEqual(v18?.analysis)
    expect(hasUsableSongEnergyAnalysis(v18)).toBe(true)
    expect(hasCurrentSongEnergyAnalysis(v18)).toBe(false)
    expect(hasCurrentSongEnergyAnalysis(currentResult)).toBe(true)
    expect(currentResult?.energyAlgorithmVersion).toBe(19)
    expect(current.mock.calls[0][0].score).toBeGreaterThan(previous.mock.calls[0][0].score)
    expect(currentResult?.analysis.grooveScore).toEqual(v15?.analysis.grooveScore)
  })

  it('preserves four-on-the-floor kick scores on a variable-tempo audio grid', async () => {
    const sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
    const durationSec = 8.2
    const beatGridMapAudio = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 4, anchorSec: 4, bpm: 150, downbeatBeatOffset: 0 }
      ],
      'analysis'
    )!
    const beatTimes = buildSongEnergyBeatLinesFromMap(beatGridMapAudio, durationSec)!.map(
      (beat) => beat.sec
    )
    const samples = new Float32Array(durationSec * sampleRate)
    for (const time of beatTimes) {
      const start = Math.round(time * sampleRate)
      for (let index = 0; index < 0.09 * sampleRate && start + index < samples.length; index += 1) {
        const seconds = index / sampleRate
        samples[start + index] =
          0.75 * Math.exp(-18 * seconds) * Math.sin(2 * Math.PI * 60 * seconds)
      }
    }
    const kickDrive = vi.fn()
    const result = await analyzeSongEnergyWithModel({
      pcmData: samples,
      sampleRate,
      channels: 1,
      beatGridMapAudio,
      onLowFrequencyEvidence: kickDrive
    })
    const expected = analyzeSongEnergyKickDrive(samples, beatTimes)?.score
    expect(expected).toBeGreaterThan(80)
    expect(kickDrive).toHaveBeenCalledWith(expect.any(Array), expected)
    expect(result?.energyAlgorithmVersion).toBe(19)
    expect(result?.analysis.grooveAlgorithmVersion).toBe(4)
    expect(result?.analysis.grooveScore).toEqual(expect.any(Number))
    expect(normalizeSongEnergyAnalysis(result?.analysis)?.grooveScore).toBe(
      result?.analysis.grooveScore
    )
  })

  it('buckets energy frames by the audio beat ordinal across clips', () => {
    const beatLines = Array.from({ length: 48 }, (_, index) => ({
      sec: index < 24 ? index * 0.5 : 12 + (index - 23) * 0.4,
      beatOrdinal: index
    }))
    const framesPerSecond = SONG_ENERGY_MODEL_SAMPLE_RATE / 256
    const frameCount = Math.round(framesPerSecond * 30)
    const frameRms = Array.from({ length: frameCount }, () => 0.2)
    const lowBandRatios = Array.from({ length: frameCount }, () => 0.3)

    const beatValues = buildSongEnergyBeatValuesFromLines({ frameRms, lowBandRatios, beatLines })

    expect(beatValues).not.toBeNull()
    const values = beatValues ?? []
    expect(values.length).toBe(48)
    expect(values[0].beatIndex).toBe(0)
    expect(values[values.length - 1].beatIndex).toBe(47)
    for (let index = 1; index < values.length; index += 1) {
      expect(values[index].beatIndex).toBeGreaterThan(values[index - 1].beatIndex)
    }
  })

  it('uses the median clip bpm instead of the first clip only', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 30, anchorSec: 30, bpm: 130, downbeatBeatOffset: 0 },
        { startSec: 60, anchorSec: 60, bpm: 140, downbeatBeatOffset: 0 }
      ],
      'analysis',
      { allowSingleClip: true }
    )
    expect(resolveSongEnergyMapBpm(map)).toBe(130)
    expect(resolveSongEnergyMapBpm(null)).toBeUndefined()
  })

  it('builds 16-beat windows from the full beat line and aligns the tail', () => {
    const beatLines = Array.from({ length: 121 }, (_, index) => ({
      sec: index * 0.5,
      beatOrdinal: index
    }))
    const frameCount = Math.round((SONG_ENERGY_MODEL_SAMPLE_RATE / 256) * 60)
    const frameRms = Array.from({ length: frameCount }, () => 0.2)
    const frameFlux = Array.from({ length: frameCount }, () => 0.1)
    const lowBandRatios = Array.from({ length: frameCount }, () => 0.3)
    const patchStarts: number[] = []
    for (let start = 0; start + 187 <= frameCount; start += 93) patchStarts.push(start)
    const modelScores = patchStarts.map(() => 55)

    const segments = buildSongEnergyTemporalSegments({
      modelScores,
      patchStarts,
      frameRms,
      frameFlux,
      lowBandRatios,
      beatLines
    })

    expect(segments.length).toBeGreaterThan(2)
    expect(segments[0].startSeconds).toBe(0)
    expect(segments[0].endSeconds).toBeCloseTo(8, 6)
    expect(segments[1].startSeconds).toBeCloseTo(8, 6)
    expect(segments[segments.length - 1].endSeconds).toBeCloseTo(60, 6)
    expect(segments.every((segment) => segment.endSeconds > segment.startSeconds)).toBe(true)
  })
})
