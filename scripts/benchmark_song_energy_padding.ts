import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createSongBeatGridMapV2FromClips } from '../src/shared/songBeatGridMapV2'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  analyzeSongEnergyWithModel,
  SONG_ENERGY_MODEL_SAMPLE_RATE as rate
} from '../src/main/workers/songEnergyModel'
import { analyzeSongEnergyContentForBenchmark } from './lib/songEnergyContentCandidate'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'

const run = async () => {
  const [manifest, output] = process.argv.slice(2)
  if (!manifest || !output)
    throw new Error('用法：tsx scripts/benchmark_song_energy_padding.ts <manifest> <output>')
  const tracks: SongEnergyBenchmarkTrack[] = JSON.parse(await readFile(manifest, 'utf8'))
  const { decodeAudioFileNativePcm: decode } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decode) throw new Error('缺少 PCM 解码器')
  const rows = []
  for (const track of tracks) {
    if ((await hashEnergyBenchmarkAudio(track.filePath)) !== track.sha256)
      throw new Error('音频身份不符：' + track.label)
    const grid = buildEnergyBenchmarkGrid(track)
    if (!grid) throw new Error('无效拍网格：' + track.label)
    const { pcmData, error } = decode(track.filePath, null, null, rate, 1)
    if (error || !pcmData?.byteLength) throw new Error(error ?? track.label)
    const audio = new Float32Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 4)
    const scores = []
    for (const [head, tail] of [
      [0, 0],
      [2.3, 0],
      [0, 4.7],
      [2.3, 4.7]
    ]) {
      const samples =
        head || tail
          ? new Float32Array(Math.round(head * rate) + audio.length + Math.round(tail * rate))
          : audio
      if (samples !== audio) samples.set(audio, Math.round(head * rate))
      const map = head
        ? createSongBeatGridMapV2FromClips(
            grid.clips.map((clip, i) => ({
              ...clip,
              startSec: i ? clip.startSec + head : 0,
              anchorSec: clip.anchorSec + head
            })),
            grid.source,
            { allowSingleClip: true }
          )
        : grid
      if (!map) throw new Error('无效平移拍网格：' + track.label)
      const params = {
        pcmData: samples,
        sampleRate: rate,
        channels: 1,
        bpm: track.bpm,
        firstBeatMs: (track.firstBeatSeconds + head) * 1000,
        beatGridMapAudio: map
      }
      for (const [method, analyze] of [
        ['production', analyzeSongEnergyWithModel],
        ['content', analyzeSongEnergyContentForBenchmark]
      ] as const) {
        const result = await analyze(params)
        scores.push({
          head,
          tail,
          method,
          energy: result?.energyScore ?? null,
          groove: result?.analysis.grooveScore ?? null,
          energyVersion: result?.energyAlgorithmVersion,
          grooveVersion: result?.analysis.grooveAlgorithmVersion,
          curve: result?.analysis.energyCurve
        })
      }
    }
    rows.push({ label: track.label, sha256: track.sha256, scores })
  }
  await writeFile(output, JSON.stringify({ tracks: rows }, null, 2) + '\n')
}
void run().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
