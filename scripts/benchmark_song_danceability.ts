// Run with tsx <this script> <tracks.json> <report.json> <isolated essentia.js package directory>.
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  buildSongEnergyMelFrames,
  SONG_ENERGY_MODEL_SAMPLE_RATE as sampleRate
} from '../src/main/workers/songEnergyMel'
import {
  getSongDanceabilityBpmFit,
  normalizeEnergyInputLevel,
  scoreSongDanceability,
  summarizeAcousticEnergy
} from '../src/main/workers/songEnergyModel'
import {
  buildSongEnergyBeatLinesFromMap,
  resolveSongEnergyMapBpm
} from '../src/main/workers/songEnergyBeatGrid'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'

type Track = SongEnergyBenchmarkTrack & { group: string }
type WasmVector = { delete(): void }
type Essentia = {
  version: string
  arrayToVector(samples: Float32Array): WasmVector
  Danceability(
    signal: WasmVector,
    maxTau: number,
    minTau: number,
    rate: number,
    tauMultiplier: number
  ): { danceability: number; dfa: WasmVector }
}
const requireModule = createRequire(import.meta.url)

const analyze = async (tracks: Track[], engine: Essentia) => {
  const { decodeAudioFileNativePcm } = requireModule(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decodeAudioFileNativePcm) throw new Error('缺少原生音频解码器')
  const rows = []
  for (const track of tracks) {
    if ((await hashEnergyBenchmarkAudio(track.filePath)) !== track.sha256)
      throw new Error('音频身份不符：' + track.label)
    const decoded = decodeAudioFileNativePcm(track.filePath, null, null, sampleRate, 1)
    if (decoded.error || !decoded.pcmData?.length) throw new Error('解码失败：' + track.label)
    const pcm = decoded.pcmData
    const raw = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
    const vec = engine.arrayToVector(raw)
    let dfa
    try {
      const result = engine.Danceability(vec, 8800, 310, sampleRate, 1.1)
      dfa = result.danceability
      result.dfa.delete()
    } finally {
      vec.delete()
    }
    if (!Number.isFinite(dfa)) throw new Error('DFA 输出无效：' + track.label)
    const { samples } = normalizeEnergyInputLevel(raw)
    const mel = buildSongEnergyMelFrames(samples)
    const duration = samples.length / sampleRate
    const analyzeGrid = (input: Track) => {
      const map = buildEnergyBenchmarkGrid(input)
      const bpm = resolveSongEnergyMapBpm(map)
      const beatLines = buildSongEnergyBeatLinesFromMap(map, duration)
      if (!beatLines || !bpm) throw new Error('无效网格：' + track.label)
      const score = summarizeAcousticEnergy({ samples, ...mel, bpm, beatLines })
      return {
        bpm,
        current: scoreSongDanceability(
          getSongDanceabilityBpmFit(bpm),
          score.rhythmicScore,
          score.activeRatio,
          score.phraseStability
        ),
        octave: score.danceabilityScore
      }
    }
    const original = analyzeGrid(track)
    const factor = original.bpm >= 105 ? 0.5 : 2
    const times = track.beatTimesSeconds
    const alternateTimes =
      factor === 0.5
        ? times?.filter((_, i) => i % 2 === 0)
        : times?.flatMap((t, i) => (i + 1 < times.length ? [t, (t + times[i + 1]) / 2] : [t]))
    const alternate = analyzeGrid({
      ...track,
      bpm: track.bpm * factor,
      beatTimesSeconds: alternateTimes
    })
    rows.push({
      label: track.label,
      group: track.group,
      sha256: track.sha256,
      duration,
      original,
      alternate,
      dfa
    })
  }
  return rows
}

const run = async () => {
  const [input, output, packageDir] = process.argv.slice(2)
  if (!packageDir || !output || !input) throw new Error('需要曲目清单、输出路径和 Essentia 包目录')
  const pkg = resolve(packageDir)
  const { Essentia, EssentiaWASM } = requireModule(pkg) as {
    Essentia: new (wasm: unknown) => Essentia
    EssentiaWASM: unknown
  }
  const version = JSON.parse(await readFile(resolve(pkg, 'package.json'), 'utf8')).version
  const engine = new Essentia(EssentiaWASM)
  const tracks = await analyze(JSON.parse(await readFile(input, 'utf8')), engine)
  await writeFile(
    output,
    JSON.stringify(
      {
        essentiaJsVersion: version,
        essentiaVersion: engine.version,
        sampleRate,
        versions: { current: 13, octave: 14 },
        tracks
      },
      null,
      2
    ) + '\n'
  )
}

void run().catch((err: unknown) => {
  process.stderr.write(String(err) + '\n')
  process.exitCode = 1
})
