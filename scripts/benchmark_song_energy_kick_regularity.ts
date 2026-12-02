import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import {
  prepareGroovePercussionComparison,
  type PercussionScores
} from './lib/songGroovePercussionCandidate'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  normalizeSongEnergyBeatGrid
} from '../src/main/workers/songEnergyBeatGrid'
import { prepareSongEnergyKickDrive } from '../src/main/workers/songEnergyKickDrive'
import {
  buildSongEnergyMelFrames,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from '../src/main/workers/songEnergyMel'
import { normalizeEnergyInputLevel } from '../src/main/workers/songEnergyModel'
import {
  buildAlignedSongGrooveBeats,
  buildSongGrooveBeats,
  measureSongGroovePattern
} from '../src/main/workers/songEnergyGroove'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'
import {
  KICK_REGULARITY_WINDOW_BEATS,
  MAX_KICK_REGULARITY_BONUS,
  scoreSongEnergyKickRegularity
} from './lib/songEnergyKickRegularity'
import {
  buildSongEnergyRhythmBeats,
  scoreSongEnergyRhythmPattern
} from './lib/songEnergyRhythmPattern'

const GROUPS = ['half-time', 'breakbeat', 'uk-garage', 'house'] as const
type Group = (typeof GROUPS)[number]
type PhraseTiming = {
  startSeconds: number
  endSeconds: number
}
type ReferencePhrase = PhraseTiming & {
  drumPower: number
  mixLowPower: number
  drumCycleSimilarity: number
  drumCycleSimilarity2: number
  onBeatHits: number
  alternatingHits: boolean
}
type ReferenceTrack = SongEnergyBenchmarkTrack & {
  group: Group
  genre: string
  phrases: ReferencePhrase[]
}
type KickRegularityScores = NonNullable<ReturnType<typeof scoreSongEnergyKickRegularity>>
type ScoredPhrase<T extends PhraseTiming = ReferencePhrase> = T &
  KickRegularityScores & {
    onsetSupportedBeats: number
    dualBonus: number
    dualKickScore: number
    rhythmBandScores: number[]
    rhythmBonus: number
    rhythmKickScore: number
    grooveWindowScore: number
    grooveV3WindowScore: number
    percussion?: PercussionScores
  }
type BassReferencePhrase = PhraseTiming & {
  drumPower: number
  bassPower: number
  mixLowPower: number
}
type BassReferenceTrack = SongEnergyBenchmarkTrack & { phrases: BassReferencePhrase[] }

const MAX_MIX_LOW_DIFFERENCE_DB = 3
const MAX_DRUM_DIFFERENCE_DB = 4
const MAX_HIT_COUNT_DIFFERENCE = 3
const MIN_CYCLE_SIMILARITY = 0.65
const MIN_CYCLE_SIMILARITY_GAP = 0.15
const MIN_FOUR_ON_FLOOR_HITS = 12
const MAX_CONTROL_HITS = 8
const MIN_DRUM_SHARE = 0.6
const MAX_BASS_DRUM_SHARE = 0.4

const dbDifference = (first: number, second: number) => Math.abs(10 * Math.log10(first / second))

const rank = (first: number, second: number) =>
  Math.abs(first - second) <= 1e-8 ? 0.5 : first > second ? 1 : 0

const scorePair = (strong: ScoredPhrase<PhraseTiming>, weak: ScoredPhrase<PhraseTiming>) => ({
  strongStartSeconds: strong.startSeconds,
  weakStartSeconds: weak.startSeconds,
  v13: rank(strong.v13KickScore, weak.v13KickScore),
  candidate: rank(strong.candidateKickScore, weak.candidateKickScore),
  dual: rank(strong.dualKickScore, weak.dualKickScore),
  rhythm: rank(strong.rhythmKickScore, weak.rhythmKickScore),
  groove: rank(strong.grooveWindowScore, weak.grooveWindowScore),
  grooveV3: rank(strong.grooveV3WindowScore, weak.grooveV3WindowScore),
  ...(strong.percussion && weak.percussion
    ? {
        percussion: {
          pcen: rank(strong.percussion.pcen, weak.percussion.pcen),
          hpss: rank(strong.percussion.hpss, weak.percussion.hpss),
          pcenLow: rank(strong.percussion.pcenLow, weak.percussion.pcenLow),
          pcenUpper: rank(strong.percussion.pcenUpper, weak.percussion.pcenUpper)
        }
      }
    : {})
})

const summarizePairs = (details: ReturnType<typeof scorePair>[]) => ({
  pairs: details.length,
  v13Wins: details.reduce((sum, pair) => sum + pair.v13, 0),
  candidateWins: details.reduce((sum, pair) => sum + pair.candidate, 0),
  dualWins: details.reduce((sum, pair) => sum + pair.dual, 0),
  rhythmWins: details.reduce((sum, pair) => sum + pair.rhythm, 0),
  grooveWins: details.reduce((sum, pair) => sum + pair.groove, 0),
  grooveV3Wins: details.reduce((sum, pair) => sum + pair.grooveV3, 0),
  details
})

const filterAudiblePhrases = <T extends { mixLowPower: number }>(phrases: readonly T[]) => {
  const orderedPower = phrases.map((phrase) => phrase.mixLowPower).sort((a, b) => a - b)
  const floor = (orderedPower[Math.floor(orderedPower.length / 2)] ?? 0) / 4
  return phrases.filter((phrase) => phrase.mixLowPower > floor)
}

const comparePhrases = (group: Group, phrases: readonly ScoredPhrase[]) => {
  const audible = filterAudiblePhrases(phrases).filter((phrase) => phrase.drumPower > 0)
  const similarity = (phrase: ReferencePhrase) =>
    group === 'half-time' ? phrase.drumCycleSimilarity2 : phrase.drumCycleSimilarity
  const details = []
  for (const strong of audible) {
    if (group === 'house') {
      if (strong.onBeatHits < MIN_FOUR_ON_FLOOR_HITS) continue
    } else if (
      strong.onBeatHits >= MIN_FOUR_ON_FLOOR_HITS ||
      similarity(strong) < MIN_CYCLE_SIMILARITY ||
      (group === 'half-time' && !strong.alternatingHits)
    ) {
      continue
    }
    for (const weak of audible) {
      if (dbDifference(strong.mixLowPower, weak.mixLowPower) > MAX_MIX_LOW_DIFFERENCE_DB) continue
      if (group === 'house') {
        if (weak.onBeatHits > MAX_CONTROL_HITS) continue
      } else if (
        Math.abs(strong.onBeatHits - weak.onBeatHits) > MAX_HIT_COUNT_DIFFERENCE ||
        similarity(strong) - similarity(weak) < MIN_CYCLE_SIMILARITY_GAP ||
        dbDifference(strong.drumPower, weak.drumPower) > MAX_DRUM_DIFFERENCE_DB
      ) {
        continue
      }
      details.push(scorePair(strong, weak))
    }
  }
  return summarizePairs(details)
}

const compareBassPhrases = (phrases: readonly ScoredPhrase<BassReferencePhrase>[]) => {
  const audible = filterAudiblePhrases(
    phrases.filter((phrase) => phrase.drumPower + phrase.bassPower > 0)
  )
  const drumShare = (phrase: BassReferencePhrase) =>
    phrase.drumPower / (phrase.drumPower + phrase.bassPower)
  const bassDominant = audible.filter((phrase) => drumShare(phrase) <= MAX_BASS_DRUM_SHARE)
  const details = []
  for (const drum of audible.filter((phrase) => drumShare(phrase) >= MIN_DRUM_SHARE)) {
    for (const bass of bassDominant) {
      if (dbDifference(drum.mixLowPower, bass.mixLowPower) <= MAX_MIX_LOW_DIFFERENCE_DB) {
        details.push(scorePair(drum, bass))
      }
    }
  }
  return summarizePairs(details)
}

type ScoredTrack = Pick<ReferenceTrack, 'label' | 'group' | 'genre' | 'sha256' | 'bpm'> & {
  fourOnFloorPhrases: number
  boostedPhrases: number
  comparison: ReturnType<typeof comparePhrases>
  phrases: ScoredPhrase[]
}

type NativeDecode = NonNullable<SongAnalysisAudioDecoderBinding['decodeAudioFileNativePcm']>

const scoreTrackPhrases = async <T extends PhraseTiming>(
  reference: SongEnergyBenchmarkTrack & { phrases: T[] },
  decode: NativeDecode,
  {
    useHistoricalGrid,
    comparePercussion
  }: { useHistoricalGrid?: boolean; comparePercussion: boolean }
): Promise<ScoredPhrase<T>[]> => {
  const { filePath, label, sha256, bpm } = reference
  if ((await hashEnergyBenchmarkAudio(filePath)) !== sha256) {
    throw new Error(`音频身份不符：${label}`)
  }
  const sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
  const { error, pcmData } = decode(filePath, null, null, sampleRate, 1)
  if (error || !pcmData?.byteLength) throw new Error(`PCM 解码失败：${label} ${error ?? ''}`)
  const samples = new Float32Array(
    pcmData.buffer,
    pcmData.byteOffset,
    pcmData.byteLength / Float32Array.BYTES_PER_ELEMENT
  )
  const durationSec = samples.length / sampleRate
  const fixedGrid = normalizeSongEnergyBeatGrid(bpm, reference.firstBeatSeconds * 1000)
  const beatTimes =
    reference.beatTimesSeconds || useHistoricalGrid
      ? buildSongEnergyBeatLinesFromMap(buildEnergyBenchmarkGrid(reference), durationSec)?.map(
          (beat) => beat.sec
        )
      : fixedGrid && buildFixedSongEnergyBeatTimes(fixedGrid, durationSec)
  if (!beatTimes) throw new Error(`拍线不可用：${label}`)
  const prepared = prepareSongEnergyKickDrive(samples, beatTimes)
  const baseline = prepared && prepared.score()
  const onsets = prepared && prepared.score({ contrastReference: 'before-onset' })
  if (!baseline || !onsets) throw new Error(`v13 或起音得分不可用：${label}`)
  if (
    onsets.beats.length !== baseline.beats.length ||
    baseline.beats.some((beat, index) => beat.timeSeconds !== onsets.beats[index].timeSeconds)
  ) {
    throw new Error(`两路逐拍时间不一致：${label}`)
  }
  const normalized = normalizeEnergyInputLevel(samples).samples
  const mel = buildSongEnergyMelFrames(normalized)
  const grooveBeats = buildSongGrooveBeats(mel, beatTimes)
  const rhythmBeats =
    normalized === samples ? grooveBeats : buildSongEnergyRhythmBeats(samples, beatTimes)
  const aligned = buildAlignedSongGrooveBeats(mel, beatTimes)
  const indexByTime = new Map(beatTimes.map((time, index) => [time, index]))
  const scorePercussion = comparePercussion
    ? prepareGroovePercussionComparison(mel, aligned.beatTimes, aligned.cells)
    : undefined
  const beats = baseline.beats.map((beat, index) => ({ ...beat, onset: onsets.beats[index].score }))
  const phrases: ScoredPhrase<T>[] = []
  for (const phrase of reference.phrases) {
    const window = beats.filter(
      (beat) =>
        beat.timeSeconds >= phrase.startSeconds - 0.001 &&
        beat.timeSeconds < phrase.endSeconds - 0.001
    )
    if (window.length !== KICK_REGULARITY_WINDOW_BEATS) continue
    const kickScores = window.map((beat) => beat.score)
    const original = scoreSongEnergyKickRegularity(kickScores)
    const dual = scoreSongEnergyKickRegularity(
      kickScores,
      window.map((beat) => beat.onset)
    )
    if (!original || !dual) continue
    const rhythmWindow = window.map((beat) => rhythmBeats.get(beat.timeSeconds))
    if (!rhythmWindow.every((beat) => beat !== undefined)) {
      throw new Error(`分频带节奏图缺少拍线：${label} ${phrase.startSeconds}`)
    }
    const rhythm = scoreSongEnergyRhythmPattern(original.v13KickScore, rhythmWindow)
    if (!rhythm) throw new Error(`分频带节奏图评分不可用：${label} ${phrase.startSeconds}`)
    const grooveWindow = window.map((beat) => grooveBeats.get(beat.timeSeconds))
    if (!grooveWindow.every((beat) => beat !== undefined)) {
      throw new Error(`律动窗口缺少拍线：${label} ${phrase.startSeconds}`)
    }
    const groove = measureSongGroovePattern(grooveWindow)
    if (!groove) throw new Error(`律动窗口评分不可用：${label} ${phrase.startSeconds}`)
    const indices = window.map((beat) => indexByTime.get(beat.timeSeconds))
    if (!indices.every((i) => i !== undefined))
      throw new Error(`律动拍线缺失：${label} ${phrase.startSeconds}`)
    const grooveV3 = measureSongGroovePattern(indices.map((i) => aligned.cells[i]))
    if (!grooveV3) throw new Error(`Groove v3 窗口评分不可用：${label} ${phrase.startSeconds}`)
    phrases.push({
      ...phrase,
      ...original,
      onsetSupportedBeats: dual.supportedBeats,
      dualBonus: dual.bonus,
      dualKickScore: dual.candidateKickScore,
      rhythmBandScores: rhythm.bandScores,
      rhythmBonus: rhythm.bonus,
      rhythmKickScore: rhythm.kickScore,
      grooveWindowScore: groove.regularity * 100,
      grooveV3WindowScore: grooveV3.regularity * 100,
      ...(scorePercussion ? { percussion: scorePercussion(indices) } : {})
    })
  }
  return phrases
}

const summarizeTrackPairs = (
  tracks: readonly { comparison: ReturnType<typeof summarizePairs> }[],
  comparePercussion: boolean
) => {
  const matched = tracks.filter((track) => track.comparison.pairs > 0)
  const macro = (
    key: 'v13Wins' | 'candidateWins' | 'dualWins' | 'rhythmWins' | 'grooveWins' | 'grooveV3Wins'
  ) =>
    matched.length
      ? matched.reduce((sum, track) => sum + track.comparison[key] / track.comparison.pairs, 0) /
        matched.length
      : null
  const details = matched.flatMap((track) => track.comparison.details)
  const summarizePercussion = (method: keyof PercussionScores) => {
    let recovered = 0
    let regressed = 0
    let trackAccuracies = 0
    for (const { comparison } of matched) {
      let credit = 0
      for (const pair of comparison.details) {
        if (!pair.percussion) throw new Error('缺少打击乐对照分数')
        const vote = pair.percussion[method]
        credit += vote
        if (vote === 1 && pair.grooveV3 < 1) recovered++
        if (vote < 1 && pair.grooveV3 === 1) regressed++
      }
      trackAccuracies += credit / comparison.pairs
    }
    return {
      accuracy: matched.length ? trackAccuracies / matched.length : null,
      recovered,
      regressed
    }
  }
  return {
    matchedTracks: matched.length,
    pairs: details.length,
    v13Accuracy: macro('v13Wins'),
    candidateAccuracy: macro('candidateWins'),
    dualAccuracy: macro('dualWins'),
    rhythmAccuracy: macro('rhythmWins'),
    grooveWindowAccuracy: macro('grooveWins'),
    grooveV3WindowAccuracy: macro('grooveV3Wins'),
    ...(comparePercussion
      ? {
          percussion: {
            pcen: summarizePercussion('pcen'),
            hpss: summarizePercussion('hpss'),
            pcenLow: summarizePercussion('pcenLow'),
            pcenUpper: summarizePercussion('pcenUpper')
          }
        }
      : {}),
    v13Correct: details.filter((pair) => pair.v13 === 1).length,
    recovered: details.filter((pair) => pair.v13 < 1 && pair.candidate === 1).length,
    regressed: details.filter((pair) => pair.v13 === 1 && pair.candidate < 1).length,
    reversed: details.filter((pair) => pair.v13 === 1 && pair.candidate === 0).length,
    dualRecovered: details.filter((pair) => pair.v13 < 1 && pair.dual === 1).length,
    dualRegressed: details.filter((pair) => pair.v13 === 1 && pair.dual < 1).length,
    dualReversed: details.filter((pair) => pair.v13 === 1 && pair.dual === 0).length,
    rhythmRecovered: details.filter((pair) => pair.v13 < 1 && pair.rhythm === 1).length,
    rhythmRegressed: details.filter((pair) => pair.v13 === 1 && pair.rhythm < 1).length,
    rhythmReversed: details.filter((pair) => pair.v13 === 1 && pair.rhythm === 0).length
  }
}

const run = async () => {
  const args = process.argv.slice(2)
  const comparePercussion = args[0] === '--groove-percussion'
  const [referencePath, reportPath, ...bassReferencePaths] = comparePercussion
    ? args.slice(1)
    : args
  if (!referencePath || !reportPath) {
    throw new Error(
      '用法：pnpm exec tsx scripts/benchmark_song_energy_kick_regularity.ts [--groove-percussion] <reference.json> <report.json> [bass-reference.json ...]'
    )
  }
  const references = JSON.parse(await readFile(referencePath, 'utf8')) as ReferenceTrack[]
  if (!Array.isArray(references) || !references.length) throw new Error('没有参照曲目')
  const require = createRequire(import.meta.url)
  const rust = require('rust_package') as SongAnalysisAudioDecoderBinding
  if (!rust.decodeAudioFileNativePcm) throw new Error('原生 PCM 解码不可用')
  const tracks: ScoredTrack[] = []
  for (const reference of references) {
    const { label, sha256, group, genre, bpm } = reference
    if (!GROUPS.includes(group)) throw new Error(`未知评测分组：${label}`)
    const phrases = await scoreTrackPhrases(reference, rust.decodeAudioFileNativePcm, {
      comparePercussion
    })
    tracks.push({
      label,
      group,
      genre,
      sha256,
      bpm,
      fourOnFloorPhrases: phrases.filter((phrase) => phrase.onBeatHits >= MIN_FOUR_ON_FLOOR_HITS)
        .length,
      boostedPhrases: phrases.filter((phrase) => phrase.bonus > 0).length,
      comparison: comparePhrases(group, phrases),
      phrases
    })
    process.stderr.write(`Analyzed ${group} ${label}\n`)
  }
  const groups = GROUPS.map((group) => {
    const roster = tracks.filter((track) => track.group === group)
    return {
      group,
      tracks: roster.length,
      phrases: roster.reduce((sum, track) => sum + track.phrases.length, 0),
      ...summarizeTrackPairs(roster, comparePercussion),
      fourOnFloorPhrases: roster.reduce((sum, track) => sum + track.fourOnFloorPhrases, 0),
      boostedPhrases: roster.reduce((sum, track) => sum + track.boostedPhrases, 0)
    }
  })
  const bassControls = []
  for (const path of bassReferencePaths) {
    const reference = JSON.parse(await readFile(path, 'utf8')) as BassReferenceTrack[]
    if (!Array.isArray(reference) || !reference.length)
      throw new Error(`没有厚贝斯参照曲目：${path}`)
    const bassTracks = []
    for (const track of reference) {
      const phrases = await scoreTrackPhrases(track, rust.decodeAudioFileNativePcm, {
        useHistoricalGrid: true,
        comparePercussion
      })
      bassTracks.push({
        label: track.label,
        sha256: track.sha256,
        comparison: compareBassPhrases(phrases)
      })
      process.stderr.write(`Analyzed bass-control ${track.label}\n`)
    }
    bassControls.push({
      reference: path,
      ...summarizeTrackPairs(bassTracks, comparePercussion),
      tracks: bassTracks
    })
  }
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        baseline: 'v13-kick-drive',
        windowBeats: KICK_REGULARITY_WINDOW_BEATS,
        maxBonus: MAX_KICK_REGULARITY_BONUS,
        pairing: {
          maxMixLowDifferenceDb: MAX_MIX_LOW_DIFFERENCE_DB,
          maxDrumDifferenceDb: MAX_DRUM_DIFFERENCE_DB,
          maxHitCountDifference: MAX_HIT_COUNT_DIFFERENCE,
          minCycleSimilarity: MIN_CYCLE_SIMILARITY,
          minCycleSimilarityGap: MIN_CYCLE_SIMILARITY_GAP,
          minFourOnFloorHits: MIN_FOUR_ON_FLOOR_HITS,
          maxControlHits: MAX_CONTROL_HITS
        },
        groups,
        bassControls,
        tracks
      },
      null,
      2
    ) + '\n',
    'utf8'
  )
}

void run().catch((error: unknown) => {
  process.stderr.write(String(error) + '\n')
  process.exitCode = 1
})
