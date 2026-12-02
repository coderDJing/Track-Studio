import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  normalizeSongEnergyBeatGrid
} from '../src/main/workers/songEnergyBeatGrid'
import { analyzeSongEnergyKickDrive } from '../src/main/workers/songEnergyKickDrive'
import {
  buildSongEnergyMelFrames,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from '../src/main/workers/songEnergyMel'
import { normalizeEnergyInputLevel } from '../src/main/workers/songEnergyModel'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'
import {
  getKickDensitySlots,
  isKickDensityModel,
  isKickSourceShareModel,
  predictSongKickDensity,
  scoreAttackSupportedDensity,
  scoreSourceWeightedDensity,
  type KickDensityModel,
  type KickSourceShareModel
} from './lib/songEnergyKickDensity'
import { compareKickOffbeatWeights } from './lib/songEnergyKickOffbeatCandidate'
import { extractOffbeatEnvelopes, predictOffbeatEnvelopes } from './lib/songEnergyOffbeatEnvelope'

async function main() {
  const args = process.argv.slice(2)
  const mapGrid = args[0] === '--map-grid'
  const [mode, roster, output, modelPath, sourcePath] = mapGrid ? args.slice(1) : args
  assert.ok(
    roster &&
      output &&
      (mode === 'features' ||
        (['score', 'score-with-attack'].includes(mode) && modelPath) ||
        (mode === 'score-with-source' && modelPath && sourcePath)),
    '用法：tsx scripts/benchmark_song_kick_density.ts [--map-grid] features <曲目.json> <特征目录> 或 score|score-with-attack|score-with-source <曲目.json> <报告.json> <计数模型.json> [来源占比模型.json]'
  )
  let model: KickDensityModel | undefined
  let modelSha256: string | undefined
  let sourceModel: KickSourceShareModel | undefined
  let sourceModelSha256: string | undefined
  if (mode === 'score-with-source') {
    const bytes = await readFile(sourcePath)
    const parsed: unknown = JSON.parse(bytes.toString('utf8'))
    assert.ok(isKickSourceShareModel(parsed), '底鼓来源占比模型格式错误')
    sourceModel = parsed
    sourceModelSha256 = createHash('sha256').update(bytes).digest('hex')
  }
  if (mode !== 'features') {
    const bytes = await readFile(modelPath)
    const parsed: unknown = JSON.parse(bytes.toString('utf8'))
    assert.ok(isKickDensityModel(parsed))
    model = parsed
    modelSha256 = createHash('sha256').update(bytes).digest('hex')
  } else await mkdir(output, { recursive: true })
  const tracks: SongEnergyBenchmarkTrack[] = JSON.parse(await readFile(roster, 'utf8'))
  assert.ok(tracks.length && new Set(tracks.map((t) => t.sha256)).size === tracks.length)
  const { decodeAudioFileNativePcm } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  assert.ok(decodeAudioFileNativePcm)
  const rate = SONG_ENERGY_MODEL_SAMPLE_RATE
  const results = []
  for (const t of tracks) {
    assert.equal(await hashEnergyBenchmarkAudio(t.filePath), t.sha256)
    const { error, pcmData } = decodeAudioFileNativePcm(t.filePath, null, null, rate, 1)
    assert.ok(!error && pcmData?.byteLength, t.label)
    const samples = new Float32Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 4)
    const duration = samples.length / rate
    const fixed = normalizeSongEnergyBeatGrid(t.bpm, t.firstBeatSeconds * 1000)
    const grid =
      t.beatTimesSeconds || mapGrid
        ? buildSongEnergyBeatLinesFromMap(buildEnergyBenchmarkGrid(t), duration)?.map((b) => b.sec)
        : fixed && buildFixedSongEnergyBeatTimes(fixed, duration)
    assert.ok(grid?.length)
    const original = analyzeSongEnergyKickDrive(samples, grid)
    assert.ok(original)
    const mel = buildSongEnergyMelFrames(normalizeEnergyInputLevel(samples).samples)
    if (model) {
      const { steadyOffbeatWeight: weight, strongestAttack } = compareKickOffbeatWeights(
        samples,
        grid,
        original
      )
      const candidate = predictSongKickDensity(mel, original, grid, weight, model)
      const source = sourceModel
        ? scoreSourceWeightedDensity(mel, original, candidate, weight, sourceModel)
        : undefined
      const calibrated = sourceModel
        ? scoreSourceWeightedDensity(mel, original, candidate, weight, sourceModel, 'training-mean')
        : undefined
      const supported =
        mode === 'score-with-attack'
          ? scoreAttackSupportedDensity(original, strongestAttack, candidate, weight)
          : undefined
      const relative = supported
        ? scoreAttackSupportedDensity(
            original,
            strongestAttack,
            candidate,
            weight,
            'relative-capped'
          )
        : undefined
      const confidenceWeighted = supported
        ? scoreAttackSupportedDensity(
            original,
            strongestAttack,
            candidate,
            weight,
            'confidence-weighted'
          )
        : undefined
      const transferOn = predictOffbeatEnvelopes(
        mel,
        candidate.slots.map((s) => s.on),
        model.off
      )
      results.push({
        sha256: t.sha256,
        label: t.label,
        weight,
        base: original.score,
        mix: candidate.score,
        ...(source && calibrated
          ? {
              sourceWeighted: source.score,
              sourceWeightedBeats: source.beats.map((b) => b.score),
              calibratedSource: calibrated.score,
              calibratedSourceBeats: calibrated.beats.map((b) => b.score)
            }
          : {}),
        ...(supported && relative && confidenceWeighted
          ? {
              attackSupported: supported.score,
              attackSupportedBeats: supported.beats.map((b) => b.score),
              relativeAttackSupported: relative.score,
              relativeAttackSupportedBeats: relative.beats.map((b) => b.score),
              confidenceWeighted: confidenceWeighted.score,
              confidenceWeightedBeats: confidenceWeighted.beats.map((b) => b.score)
            }
          : {}),
        beats: original.beats.map((b, i) => [b.timeSeconds, b.score, candidate.beats[i].score]),
        slots: candidate.slots.map((s, i) => [
          s.index,
          s.off,
          candidate.on[i],
          candidate.off[i],
          transferOn[i]
        ])
      })
    } else {
      const slots = getKickDensitySlots(original, grid)
      const times = slots.flatMap((s) => [s.on, s.off])
      const features = extractOffbeatEnvelopes(mel, times)
      const bytes = Buffer.from(features.buffer, features.byteOffset, features.byteLength)
      const digest = createHash('sha256').update(bytes).digest('hex')
      await writeFile(join(output, t.sha256 + '.f32'), bytes)
      await writeFile(
        join(output, t.sha256 + '.json'),
        JSON.stringify({ sha256: t.sha256, times, featuresSha256: digest })
      )
    }
  }
  if (model)
    await writeFile(output, JSON.stringify({ modelSha256, sourceModelSha256, tracks: results }))
}
void main().catch((error: unknown) => {
  process.stderr.write(String(error) + '\n')
  process.exitCode = 1
})
