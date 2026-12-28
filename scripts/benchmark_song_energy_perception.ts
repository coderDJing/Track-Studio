import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import { createRealInputFft } from '../src/shared/realInputFft'
import {
  FFT_SIZE,
  FRAME_HOP_SIZE,
  SONG_ENERGY_MODEL_SAMPLE_RATE as rate
} from '../src/main/workers/songEnergyMel'
import { analyzeSongEnergyV14ForBenchmark } from '../src/main/workers/songEnergyModel'
import { benchmarkEnergyDemos, benchmarkEnergyManifest } from './lib/songEnergyComparison'
import { scoreShortEnergyClip } from './lib/songEnergyShortClipCandidate'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'

type Vector = { delete(): void }
type Essentia = {
  arrayToVector(pcm: Float32Array): Vector
  OnsetRate(signal: Vector): { onsetRate: number; onsets: Vector }
}

const transform = createRealInputFft(FFT_SIZE)
const hann = Float64Array.from(
  { length: FFT_SIZE },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1))
)

// Power above 1.5 kHz divided by total power, using the analysis frontend's 16 kHz bandwidth.
const brightness = (pcm: Float32Array) => {
  const highBin = Math.ceil((1500 * FFT_SIZE) / rate)
  const real = new Float64Array(FFT_SIZE)
  const imaginary = new Float64Array(FFT_SIZE)
  let total = 0
  let high = 0
  for (let start = -FFT_SIZE / 2; start + FFT_SIZE / 2 <= pcm.length; start += FRAME_HOP_SIZE) {
    for (let i = 0; i < FFT_SIZE; i++) real[i] = (pcm[start + i] ?? 0) * hann[i]
    imaginary.fill(0)
    transform(real, imaginary)
    for (let i = 0; i <= FFT_SIZE / 2; i++) {
      const power = real[i] ** 2 + imaginary[i] ** 2
      total += power
      if (i >= highBin) high += power
    }
  }
  return total ? high / total : 0
}

async function run() {
  const args = process.argv.slice(2)
  const [input, output, pkg, gainArg] = args
  const usage = [
    'pnpm exec tsx scripts/benchmark_song_energy_perception.ts',
    '  --demo [output.json]                   示例曲 v18/v19 对照',
    '  <manifest> <output> [--gain -12]       听感数据集 v18/v19 对照',
    '  <manifest> <output> <essentia.js 目录> [增益 dB]   历史 v14 实验'
  ].join('\n')
  if (input === '--demo' && args.length <= 2) return benchmarkEnergyDemos(output)
  const gainDb = Number(gainArg ?? 0)
  if (!input || input.startsWith('--') || !output || !Number.isFinite(gainDb) || args.length > 4)
    throw new Error(usage)
  if (!pkg || (pkg === '--gain' && gainArg !== undefined))
    return benchmarkEnergyManifest(input, output, gainDb)
  if (pkg.startsWith('--')) throw new Error(usage)

  // Keep the original positional Essentia.js experiment on its 16 kHz input.
  const req = createRequire(import.meta.url)
  const api = req(resolve(pkg)) as {
    Essentia: new (wasm: unknown) => Essentia
    EssentiaWASM: unknown
  }
  const engine = new api.Essentia(api.EssentiaWASM)
  const { decodeAudioFileNativePcm: decode } = req(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decode) throw new Error('缺少原生 PCM 解码器')
  const tracks: SongEnergyBenchmarkTrack[] = JSON.parse(await readFile(input, 'utf8'))
  const rows = []
  for (const track of tracks) {
    if ((await hashEnergyBenchmarkAudio(track.filePath)) !== track.sha256)
      throw new Error(track.label)
    const pcmAt = (hz: number) => {
      const { pcmData, error } = decode(track.filePath, null, null, hz, 1)
      if (error || !pcmData?.byteLength) throw new Error(error ?? track.label)
      const pcm = new Float32Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 4)
      const gain = 10 ** (gainDb / 20)
      return gainDb ? Float32Array.from(pcm, (value) => value * gain) : pcm
    }
    const pcm = pcmAt(rate)
    const grid = buildEnergyBenchmarkGrid(track)
    if (!grid) throw new Error('无效拍网格 ' + track.label)
    const start = performance.now()
    let shortClipScore: number | undefined
    const result = await analyzeSongEnergyV14ForBenchmark({
      pcmData: pcm,
      sampleRate: rate,
      channels: 1,
      bpm: track.bpm,
      firstBeatMs: track.firstBeatSeconds * 1000,
      beatGridMapAudio: grid,
      onShortClipEvidence: (evidence) => {
        shortClipScore = scoreShortEnergyClip(evidence)
      }
    })
    if (result?.energyAlgorithmVersion !== 14 || shortClipScore === undefined)
      throw new Error('缺少 v14 能量分数 ' + track.label)
    const baseEnd = performance.now()
    const ratio = brightness(pcm)
    const brightEnd = performance.now()
    const vector = engine.arrayToVector(pcmAt(44100))
    let onsetRate: number
    try {
      const info = engine.OnsetRate(vector)
      onsetRate = info.onsetRate
      info.onsets.delete()
    } finally {
      vector.delete()
    }
    if (!Number.isFinite(onsetRate)) throw new Error('无效起音密度 ' + track.label)
    rows.push({
      label: track.label,
      sha256: track.sha256,
      bpm: track.bpm,
      duration: pcm.length / rate,
      version: result.energyAlgorithmVersion,
      energy: result.energyScore,
      shortClipScore,
      brightness: ratio,
      onsetRate,
      baseMs: baseEnd - start,
      brightnessMs: brightEnd - baseEnd,
      onsetMs: performance.now() - brightEnd
    })
    await writeFile(output, JSON.stringify({ gainDb, tracks: rows }, null, 2) + '\n')
  }
}
void run().catch((e: unknown) => {
  console.error(e)
  process.exitCode = 1
})
