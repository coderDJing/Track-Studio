import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  analyzeSongEnergyV14ForBenchmark,
  scoreSongEnergyCoverageForBenchmark,
  SONG_ENERGY_MODEL_SAMPLE_RATE as sampleRate
} from '../src/main/workers/songEnergyModel'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'

const run = async () => {
  const [manifest, output, ffmpeg] = process.argv.slice(2)
  if (!manifest || !output || !ffmpeg)
    throw new Error(
      '用法：tsx scripts/benchmark_song_energy_coverage.ts <manifest> <output> <ffmpeg>'
    )
  const tracks: SongEnergyBenchmarkTrack[] = JSON.parse(await readFile(manifest, 'utf8'))
  const { decodeAudioFileNativePcm: decode } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decode) throw new Error('缺少 PCM 解码器')
  const scratch = await mkdtemp(join(tmpdir(), 'frkb-energy-coverage-'))
  const rows = []
  try {
    for (const track of tracks) {
      if ((await hashEnergyBenchmarkAudio(track.filePath)) !== track.sha256)
        throw new Error('音频身份不符：' + track.label)
      const grid = buildEnergyBenchmarkGrid(track)
      if (!grid) throw new Error('无效拍网格：' + track.label)
      const scores = []
      for (const variant of ['source', 'mp3', 'aac'] as const) {
        let file = track.filePath
        if (variant !== 'source') {
          file = join(scratch, variant === 'mp3' ? 'encoded.mp3' : 'encoded.m4a')
          const encoded = spawnSync(
            ffmpeg,
            [
              '-v',
              'error',
              '-i',
              track.filePath,
              '-map',
              '0:a:0',
              '-c:a',
              variant === 'mp3' ? 'libmp3lame' : 'aac',
              '-b:a',
              '128k',
              '-y',
              file
            ],
            { encoding: 'utf8', windowsHide: true }
          )
          if (encoded.error || encoded.status !== 0)
            throw new Error(encoded.error?.message ?? encoded.stderr)
        }
        const { pcmData, error } = decode(file, null, null, sampleRate, 1)
        if (error || !pcmData?.byteLength) throw new Error(error ?? '解码失败：' + file)
        const input = {
          pcmData,
          sampleRate,
          channels: 1,
          bpm: track.bpm,
          firstBeatMs: track.firstBeatSeconds * 1000,
          beatGridMapAudio: grid
        }
        const base = await analyzeSongEnergyV14ForBenchmark(input)
        const fractional = await scoreSongEnergyCoverageForBenchmark(input)
        if (base?.energyAlgorithmVersion !== 14 || fractional === null)
          throw new Error('缺少 v14 对照分数：' + track.label)
        scores.push({
          variant,
          v14: base.energyScore,
          fractional,
          coverage: base.analysis.highEnergyCoverageScore
        })
      }
      rows.push({ label: track.label, sha256: track.sha256, scores })
    }
    await writeFile(output, JSON.stringify({ bitrateKbps: 128, tracks: rows }, null, 2) + '\n')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

void run().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
