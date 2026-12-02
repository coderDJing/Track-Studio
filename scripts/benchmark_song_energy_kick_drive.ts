import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'
import {
  analyzeSongEnergyV12ForBenchmark,
  buildSongEnergyBeatLinesFromMap,
  buildSongEnergyMelFrames,
  normalizeEnergyInputLevel,
  scoreSongEnergyLowFrequency
} from '../src/main/workers/songEnergyModel'
import { FRAME_HOP_SIZE, SONG_ENERGY_MODEL_SAMPLE_RATE } from '../src/main/workers/songEnergyMel'
import {
  buildSongEnergyKickDriveCandidateScore,
  compareSongEnergyKickDrive
} from '../src/main/workers/songEnergyKickDriveComparison'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import { compareKickOffbeatWeights } from './lib/songEnergyKickOffbeatCandidate'
import { predictRecurringOffbeats } from './lib/songEnergyOffbeatRecurrence'
import {
  isOffbeatEnvelopeModel,
  predictOffbeatEnvelopes,
  predictOffbeatPeaks
} from './lib/songEnergyOffbeatEnvelope'

type ReferencePhrase = {
  startSeconds: number
  endSeconds: number
  drumPower: number
  bassPower: number
  mixLowPower: number
}

type ReferenceTrack = SongEnergyBenchmarkTrack & { phrases: ReferencePhrase[] }

type ScoredPhrase = ReferencePhrase & {
  v12Low: number
  kickDrive: number
  offbeatKickDrive: number
  repeatedKickDrive: number
  repeatedFillKickDrive: number
  steadyKickDrive: number
  steadyEnvelopeKickDrive?: number
  matchedWeightKickDrive: number
  phaseKickDrive: number
  phaseHpssKickDrive: number
  drumShare: number
}

const MIN_DRUM_SHARE = 0.6
const MAX_BASS_DOMINANT_DRUM_SHARE = 0.4
const MAX_MATCHED_LOW_POWER_DB = 3
const AUDIBLE_LOW_POWER_FRACTION = 0.25

const measurePairAccuracy = (phrases: readonly ScoredPhrase[]) => {
  const lowPowers = phrases.map((phrase) => phrase.mixLowPower).sort((a, b) => a - b)
  const lowPowerFloor =
    (lowPowers[Math.floor(lowPowers.length / 2)] ?? 0) * AUDIBLE_LOW_POWER_FRACTION
  const audible = phrases.filter((phrase) => phrase.mixLowPower > lowPowerFloor)
  let pairs = 0
  let v12Wins = 0
  let candidateWins = 0
  let offbeatWins = 0
  let repeatedWins = 0
  let repeatedFillWins = 0
  let steadyWins = 0
  let steadyEnvelopeWins = 0
  let matchedWeightWins = 0
  let phaseWins = 0
  let phaseHpssWins = 0
  const drumPhrases = new Set<ScoredPhrase>()
  const bassPhrases = new Set<ScoredPhrase>()
  const rank = (drum: number, bass: number) => (drum > bass ? 1 : drum === bass ? 0.5 : 0)
  const bassDominant = audible.filter((phrase) => phrase.drumShare <= MAX_BASS_DOMINANT_DRUM_SHARE)
  for (const drum of audible.filter((phrase) => phrase.drumShare >= MIN_DRUM_SHARE)) {
    for (const bass of bassDominant) {
      const differenceDb = Math.abs(10 * Math.log10(drum.mixLowPower / bass.mixLowPower))
      if (differenceDb > MAX_MATCHED_LOW_POWER_DB) continue
      pairs += 1
      v12Wins += rank(drum.v12Low, bass.v12Low)
      candidateWins += rank(drum.kickDrive, bass.kickDrive)
      offbeatWins += rank(drum.offbeatKickDrive, bass.offbeatKickDrive)
      repeatedWins += rank(drum.repeatedKickDrive, bass.repeatedKickDrive)
      repeatedFillWins += rank(drum.repeatedFillKickDrive, bass.repeatedFillKickDrive)
      steadyWins += rank(drum.steadyKickDrive, bass.steadyKickDrive)
      if (
        drum.steadyEnvelopeKickDrive !== undefined &&
        bass.steadyEnvelopeKickDrive !== undefined
      ) {
        steadyEnvelopeWins += rank(drum.steadyEnvelopeKickDrive, bass.steadyEnvelopeKickDrive)
      }
      matchedWeightWins += rank(drum.matchedWeightKickDrive, bass.matchedWeightKickDrive)
      phaseWins += rank(drum.phaseKickDrive, bass.phaseKickDrive)
      phaseHpssWins += rank(drum.phaseHpssKickDrive, bass.phaseHpssKickDrive)
      drumPhrases.add(drum)
      bassPhrases.add(bass)
    }
  }
  return {
    pairs,
    drumPhrases: drumPhrases.size,
    bassPhrases: bassPhrases.size,
    v12Wins,
    candidateWins,
    offbeatWins,
    repeatedWins,
    repeatedFillWins,
    steadyWins,
    ...(phrases.some((p) => p.steadyEnvelopeKickDrive !== undefined) ? { steadyEnvelopeWins } : {}),
    matchedWeightWins,
    phaseWins,
    phaseHpssWins
  }
}

const run = async () => {
  const [referencePath, reportPath, envelopeModelPath, envelopeMode = 'center'] =
    process.argv.slice(2)
  if (!referencePath || !reportPath) {
    throw new Error(
      '用法：pnpm exec tsx scripts/benchmark_song_energy_kick_drive.ts <reference.json> <report.json> [offbeat-model.json] [center|peak|recurring]'
    )
  }
  if (!['center', 'peak', 'recurring'].includes(envelopeMode))
    throw new Error('未知的反拍频谱评分方式')
  const references = JSON.parse(await readFile(referencePath, 'utf8')) as ReferenceTrack[]
  const modelBytes = envelopeModelPath ? await readFile(envelopeModelPath) : undefined
  const parsed: unknown = modelBytes && JSON.parse(modelBytes.toString('utf8'))
  const model = isOffbeatEnvelopeModel(parsed) ? parsed : undefined
  if (modelBytes && !model) throw new Error('无效的反拍频谱模型')
  if (!Array.isArray(references) || !references.length) throw new Error('没有参照曲目')
  const require = createRequire(import.meta.url)
  const rust = require('rust_package') as SongAnalysisAudioDecoderBinding
  if (!rust.decodeAudioFileNativePcm) throw new Error('原生 PCM 解码不可用')
  const sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
  const tracks = []
  for (const reference of references) {
    const { filePath, label, sha256 } = reference
    if ((await hashEnergyBenchmarkAudio(filePath)) !== sha256)
      throw new Error(`音频身份不符：${label}`)
    const { error, pcmData } = rust.decodeAudioFileNativePcm(filePath, null, null, sampleRate, 1)
    if (error || !pcmData?.byteLength) throw new Error(`PCM 解码失败：${label} ${error ?? ''}`)
    const samples = new Float32Array(
      pcmData.buffer,
      pcmData.byteOffset,
      pcmData.byteLength / Float32Array.BYTES_PER_ELEMENT
    )
    const beatGridMapAudio = buildEnergyBenchmarkGrid(reference)
    const beatLines = buildSongEnergyBeatLinesFromMap(beatGridMapAudio, samples.length / sampleRate)
    if (!beatGridMapAudio || !beatLines) throw new Error(`拍线不可用：${label}`)
    let v12FrameRatios: readonly number[] = []
    let v12LowFrequencyScore = 0
    const v12 = await analyzeSongEnergyV12ForBenchmark({
      pcmData,
      sampleRate,
      channels: 1,
      beatGridMapAudio,
      onLowFrequencyEvidence: (frameRatios, score) => {
        v12FrameRatios = frameRatios
        v12LowFrequencyScore = score
      }
    })
    const beatTimes = beatLines.map((beat) => beat.sec)
    const kick = compareSongEnergyKickDrive(samples, beatTimes)
    if (!v12 || v12.energyAlgorithmVersion !== 12 || !v12FrameRatios.length || !kick) {
      throw new Error(`v12 或候选评分不可用：${label}`)
    }
    const offbeat = compareKickOffbeatWeights(
      samples,
      beatTimes,
      kick.current,
      model
        ? (midpoints) => {
            const mel = buildSongEnergyMelFrames(normalizeEnergyInputLevel(samples).samples)
            if (envelopeMode === 'recurring')
              return predictRecurringOffbeats(mel, beatTimes, midpoints, model)
            return envelopeMode === 'peak'
              ? predictOffbeatPeaks(mel, beatTimes, midpoints, model)
              : predictOffbeatEnvelopes(mel, midpoints, model)
          }
        : undefined
    )
    const alignedScores = kick.current.beats.map((beat, index) => ({
      ...beat,
      offbeat: offbeat.fixed.beats[index].score,
      repeated: offbeat.repeated.beats[index].score,
      repeatedFill: offbeat.repeatedFill.beats[index].score,
      steady: offbeat.steady.beats[index].score,
      envelope: offbeat.steadyEnvelope?.beats[index].score,
      matchedWeight: offbeat.matchedWeight.beats[index].score,
      phase: kick.phase.beats[index].score,
      phaseHpss: kick.phaseHpss.beats[index].score
    }))
    const phrases: ScoredPhrase[] = []
    for (const phrase of reference.phrases) {
      const { startSeconds, endSeconds, drumPower, bassPower } = phrase
      const beats = alignedScores.filter(
        (beat) => beat.timeSeconds >= startSeconds - 0.001 && beat.timeSeconds < endSeconds - 0.001
      )
      if (beats.length !== 16 || drumPower + bassPower <= 0) continue
      const firstFrame = Math.ceil((startSeconds * sampleRate) / FRAME_HOP_SIZE)
      const endFrame = Math.ceil((endSeconds * sampleRate) / FRAME_HOP_SIZE)
      phrases.push({
        ...phrase,
        drumShare: drumPower / (drumPower + bassPower),
        v12Low: scoreSongEnergyLowFrequency(v12FrameRatios.slice(firstFrame, endFrame)),
        kickDrive: beats.reduce((sum, beat) => sum + beat.score, 0) / beats.length,
        offbeatKickDrive: beats.reduce((sum, beat) => sum + beat.offbeat, 0) / beats.length,
        repeatedKickDrive: beats.reduce((sum, beat) => sum + beat.repeated, 0) / beats.length,
        repeatedFillKickDrive:
          beats.reduce((sum, beat) => sum + beat.repeatedFill, 0) / beats.length,
        steadyKickDrive: beats.reduce((sum, beat) => sum + beat.steady, 0) / beats.length,
        ...(offbeat.steadyEnvelope
          ? {
              steadyEnvelopeKickDrive:
                beats.reduce((sum, beat) => sum + beat.envelope!, 0) / beats.length
            }
          : {}),
        matchedWeightKickDrive:
          beats.reduce((sum, beat) => sum + beat.matchedWeight, 0) / beats.length,
        phaseKickDrive: beats.reduce((sum, beat) => sum + beat.phase, 0) / beats.length,
        phaseHpssKickDrive: beats.reduce((sum, beat) => sum + beat.phaseHpss, 0) / beats.length
      })
    }
    tracks.push({
      label,
      sha256,
      bpm: reference.bpm,
      gridSource: reference.beatTimesSeconds ? 'beat-this-detected' : 'beat-this-fixed-fit',
      gridP90ErrorMs: reference.gridP90ErrorMs,
      v12EnergyScore: v12.energyScore,
      candidateEnergyScore: buildSongEnergyKickDriveCandidateScore(
        v12.energyScore,
        v12LowFrequencyScore,
        kick.current.score
      ),
      v12LowFrequencyScore,
      kickDriveScore: kick.current.score,
      offbeatKickDriveScore: offbeat.fixed.score,
      repeatedKickDriveScore: offbeat.repeated.score,
      repeatedFillKickDriveScore: offbeat.repeatedFill.score,
      steadyKickDriveScore: offbeat.steady.score,
      ...(offbeat.steadyEnvelope
        ? { steadyEnvelopeKickDriveScore: offbeat.steadyEnvelope.score }
        : {}),
      steadyOffbeatWeight: offbeat.steadyOffbeatWeight,
      meanOffbeatWeight: offbeat.meanWeight,
      phaseKickDriveScore: kick.phase.score,
      phaseHpssKickDriveScore: kick.phaseHpss.score,
      estimatedPhaseOffsetsMs: kick.estimatedOffsetsMs.filter((_, index) => index % 16 === 0),
      comparison: measurePairAccuracy(phrases),
      phrases
    })
    process.stderr.write(`Analyzed ${label}\n`)
  }
  const comparable = tracks.filter((track) => track.comparison.pairs > 0)
  const macroAccuracy = (
    key:
      | 'v12Wins'
      | 'candidateWins'
      | 'offbeatWins'
      | 'repeatedWins'
      | 'repeatedFillWins'
      | 'steadyWins'
      | 'matchedWeightWins'
      | 'phaseWins'
      | 'phaseHpssWins'
  ) =>
    comparable.length
      ? comparable.reduce((sum, track) => sum + track.comparison[key] / track.comparison.pairs, 0) /
        comparable.length
      : null
  const report = {
    pairing: {
      beatsPerPhrase: 16,
      minDrumShare: MIN_DRUM_SHARE,
      maxBassDominantDrumShare: MAX_BASS_DOMINANT_DRUM_SHARE,
      maxMatchedLowPowerDb: MAX_MATCHED_LOW_POWER_DB,
      audibleFractionOfMedianLowPower: AUDIBLE_LOW_POWER_FRACTION,
      tieCredit: 0.5
    },
    tracksCompared: comparable.length,
    phrasePairs: comparable.reduce((sum, track) => sum + track.comparison.pairs, 0),
    distinctMatchedPhrases: comparable.reduce(
      (sum, track) => sum + track.comparison.drumPhrases + track.comparison.bassPhrases,
      0
    ),
    v12TrackMeanPairAccuracy: macroAccuracy('v12Wins'),
    candidateTrackMeanPairAccuracy: macroAccuracy('candidateWins'),
    offbeatTrackMeanPairAccuracy: macroAccuracy('offbeatWins'),
    repeatedTrackMeanPairAccuracy: macroAccuracy('repeatedWins'),
    repeatedFillTrackMeanPairAccuracy: macroAccuracy('repeatedFillWins'),
    steadyTrackMeanPairAccuracy: macroAccuracy('steadyWins'),
    ...(modelBytes
      ? {
          envelopeModelSha256: createHash('sha256').update(modelBytes).digest('hex'),
          envelopeMode,
          steadyEnvelopeTrackMeanPairAccuracy: comparable.length
            ? comparable.reduce(
                (sum, t) => sum + t.comparison.steadyEnvelopeWins! / t.comparison.pairs,
                0
              ) / comparable.length
            : null
        }
      : {}),
    matchedWeightTrackMeanPairAccuracy: macroAccuracy('matchedWeightWins'),
    phaseTrackMeanPairAccuracy: macroAccuracy('phaseWins'),
    phaseHpssTrackMeanPairAccuracy: macroAccuracy('phaseHpssWins'),
    tracks
  }
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
}

void run().catch((error: unknown) => {
  process.stderr.write(String(error) + '\n')
  process.exitCode = 1
})
