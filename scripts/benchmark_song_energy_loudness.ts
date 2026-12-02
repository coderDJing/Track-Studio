import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  analyzeSongEnergyV14ForBenchmark,
  analyzeSongEnergyLevelForBenchmark,
  normalizeEnergyInputLevel
} from '../src/main/workers/songEnergyModel'
import {
  buildEnergyBenchmarkGrid,
  filterEnergyBenchmarkAudio,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'

const sampleRate = 16000
const gainLimits = [0.125, 8] as const
const masteringFilters = {
  compression: 'acompressor=threshold=0.125:ratio=3:attack=12:release=120:knee=2',
  eq: 'bass=g=3:f=100,treble=g=2:f=3500,volume=-5dB'
} as const

const measureR128 = (ffmpeg: string, samples: Float32Array) => {
  const process = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-nostats',
      '-f',
      'f32le',
      '-ar',
      String(sampleRate),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-af',
      'ebur128=peak=true:framelog=verbose',
      '-f',
      'null',
      '-'
    ],
    {
      input: Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength),
      encoding: 'utf8',
      windowsHide: true
    }
  )
  if (process.error || process.status !== 0)
    throw new Error(process.error?.message ?? process.stderr)
  const integrated = /Integrated loudness:\s*I:\s*([-\d.]+) LUFS/g
  const peaks = /True peak:\s*Peak:\s*([-\d.]+) dBFS/g
  const lufs = Number([...process.stderr.matchAll(integrated)].at(-1)?.[1])
  const peakDb = Number([...process.stderr.matchAll(peaks)].at(-1)?.[1])
  if (!Number.isFinite(lufs) || !Number.isFinite(peakDb)) throw new Error('缺少 EBU R128 测量结果')
  const gain = Math.min(
    0.98 * 10 ** (-peakDb / 20),
    Math.max(gainLimits[0], Math.min(gainLimits[1], 10 ** ((-18 - lufs) / 20)))
  )
  return { lufs, peakDb, gain }
}

const run = async () => {
  const [input, output, ffmpeg, mode = 'gain'] = process.argv.slice(2)
  if (!ffmpeg || !['gain', 'paired', 'controlled'].includes(mode))
    throw new Error(
      '用法：tsx scripts/benchmark_song_energy_loudness.ts <manifest.json> <result.json> <ffmpeg> [gain|paired|controlled]'
    )
  const tracks: (SongEnergyBenchmarkTrack & { group: string })[] = JSON.parse(
    await readFile(input, 'utf8')
  )
  const { decodeAudioFileNativePcm } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decodeAudioFileNativePcm) throw new Error('缺少 PCM 解码器')
  const rows = []
  for (const track of tracks) {
    if ((await hashEnergyBenchmarkAudio(track.filePath)) !== track.sha256)
      throw new Error('音频身份不符：' + track.label)
    const { pcmData, error } = decodeAudioFileNativePcm(track.filePath, null, null, sampleRate, 1)
    if (error || !pcmData?.byteLength) throw new Error(error ?? track.label)
    const raw = new Float32Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 4)
    const grid = buildEnergyBenchmarkGrid(track)
    if (!grid) throw new Error('缺少网格：' + track.label)
    const scores = []
    const variants =
      mode === 'controlled'
        ? (['original', 'compression', 'eq'] as const)
        : mode === 'paired'
          ? (['original'] as const)
          : [0, -6, -12]
    for (const variant of variants) {
      const db = typeof variant === 'number' ? variant : 0
      let pcm = raw
      if (variant === 'compression' || variant === 'eq') {
        pcm = filterEnergyBenchmarkAudio(ffmpeg, raw, sampleRate, masteringFilters[variant])
      } else if (db !== 0) {
        const gain = 10 ** (db / 20)
        pcm = Float32Array.from(raw, (x) => x * gain)
      }
      const measured = measureR128(ffmpeg, pcm)
      const params = {
        pcmData: pcm,
        sampleRate,
        channels: 1,
        bpm: track.bpm,
        firstBeatMs: track.firstBeatSeconds * 1000,
        beatGridMapAudio: grid
      }
      for (const method of ['v14', 'wide', 'r128'] as const) {
        const result =
          method === 'v14'
            ? await analyzeSongEnergyV14ForBenchmark(params)
            : await analyzeSongEnergyLevelForBenchmark(
                params,
                method === 'wide'
                  ? (x) => normalizeEnergyInputLevel(x, gainLimits)
                  : (x) => ({
                      samples:
                        Math.abs(measured.gain - 1) < 0.01
                          ? x
                          : Float32Array.from(x, (v) => v * measured.gain)
                    })
              )
        if (
          result?.energyAlgorithmVersion !== 14 ||
          result.analysis.grooveScore === undefined ||
          result.analysis.danceabilityScore === undefined
        )
          throw new Error('缺少 v14 分数：' + track.label)
        scores.push({
          db,
          ...(mode === 'gain' ? {} : { variant }),
          method,
          energy: result.energyScore,
          dance: result.analysis.danceabilityScore,
          groove: result.analysis.grooveScore,
          grooveAlgorithmVersion: result.analysis.grooveAlgorithmVersion,
          ...(method === 'r128' ? measured : {})
        })
      }
    }
    rows.push({ label: track.label, sha256: track.sha256, group: track.group, scores })
    await writeFile(
      output,
      JSON.stringify(
        {
          sampleRate,
          gainLimits,
          ...(mode === 'controlled' ? { masteringFilters } : {}),
          tracks: rows
        },
        null,
        2
      ) + '\n'
    )
    console.log(rows.length + '/' + tracks.length, track.label)
  }
}
void run().catch((err: unknown) => {
  console.error(err)
  process.exitCode = 1
})
