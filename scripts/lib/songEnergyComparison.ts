import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { SongAnalysisAudioDecoderBinding } from '../../src/main/workers/songAnalysisAudioDecoder'
import {
  SONG_ENERGY_ANALYSIS_SAMPLE_RATE as sampleRate,
  analyzeSongEnergyV18ForBenchmark,
  analyzeSongEnergyWithModel,
  type SongEnergyModelInput,
  type SongEnergyScoreContributions
} from '../../src/main/workers/songEnergyModel'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './songEnergyBenchmarkInputs'

// Fixed reference grids and excerpt offsets reproduce the original listening probes.
// These three files are regression examples. They have no human energy labels.
const demoTracks = [
  {
    fileName: 'Armand Van Helden - I Want Your Soul (AVH Rework).mp3',
    sha256: '3eab3d4053952bf6954d6abac19e76fc56ddb276e62d1da7c34fd0214bd04098',
    bpm: 128,
    firstBeatMs: 16,
    excerptStartPhrase: 14
  },
  {
    fileName: 'Oden & Fatzo, Poppy Baskcomb - Tell Me What You Want (Extended Mix).mp3',
    sha256: 'aa5436ddf59517534bbd37879f6a643afcdb3008c058356e3a81345f60e3aff9',
    bpm: 128,
    firstBeatMs: 50,
    excerptStartPhrase: 7
  },
  {
    fileName: 'War - Low Rider (Kyle Watson Remix).mp3',
    sha256: 'f50846b0b5efa0b2023f6ce656e604da29dc3991c30ee8fdf85116abc6990f24',
    bpm: 129,
    firstBeatMs: 42,
    excerptStartPhrase: 32
  }
]

export class UnscoredEnergyError extends Error {}

export const decodeEnergyPcm = (filePath: string, maxDurationSec: number | null = null) => {
  const { decodeAudioFileNativePcm: decode } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decode) throw new Error('缺少原生 PCM 解码器')
  const audio = decode(filePath, null, maxDurationSec, sampleRate, 1)
  if (
    audio.error ||
    !audio.pcmData?.byteLength ||
    audio.sampleRate !== sampleRate ||
    audio.channels !== 1
  )
    throw new UnscoredEnergyError(audio.error || '未取得 32 kHz 单声道 PCM ' + filePath)
  const data = audio.pcmData
  return new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
}

const loadPcm = async (filePath: string, sha256: string) => {
  if ((await hashEnergyBenchmarkAudio(filePath)) !== sha256)
    throw new Error('音频内容与清单不符 ' + filePath)
  return decodeEnergyPcm(filePath)
}

const amplify = (pcm: Float32Array, gainDb: number) => {
  const gain = 10 ** (gainDb / 20)
  return gainDb === 0 ? pcm : pcm.map((sample) => sample * gain)
}

type Grid = Pick<SongEnergyModelInput, 'bpm' | 'firstBeatMs' | 'beatGridMapAudio'>

export const compareSongEnergy = async (pcmData: Float32Array, grid: Grid) => {
  const input = { pcmData, sampleRate, channels: 1, ...grid }
  const score = async (version: 18 | 19) => {
    const analyze = version === 18 ? analyzeSongEnergyV18ForBenchmark : analyzeSongEnergyWithModel
    const start = performance.now()
    let contributions: SongEnergyScoreContributions | undefined
    let kick: number | undefined
    const result = await analyze({
      ...input,
      onScoreContributions: (parts) => {
        contributions = parts
      },
      onKickDriveEvidence: (evidence) => {
        kick = evidence.score
      }
    })
    if (!result) throw new UnscoredEnergyError('缺少对应版本的能量分数 v' + version)
    if (result.energyAlgorithmVersion !== version || result.analysis.version !== version)
      throw new Error('缺少对应版本的能量分数 v' + version)
    const { analysis } = result
    return {
      version,
      energy: result.energyScore,
      contributions,
      kick,
      dancefloorScore: analysis.dancefloorScore,
      rhythmicScore: analysis.rhythmicScore,
      grooveScore: analysis.grooveScore,
      drivingScore: analysis.drivingScore,
      highEnergyCoverageScore: analysis.highEnergyCoverageScore,
      dropScore: analysis.dropScore,
      breakdownScore: analysis.breakdownScore,
      dropCount: analysis.dropCount,
      breakdownCount: analysis.breakdownCount,
      confidence: analysis.confidence,
      elapsedMs: performance.now() - start
    }
  }
  return { v18: await score(18), v19: await score(19) }
}

export const buildDriveComparison = (
  pcm: Float32Array,
  {
    bpm,
    firstBeatMs,
    excerptStartPhrase
  }: {
    bpm: number
    firstBeatMs: number
    excerptStartPhrase: number
  }
) => {
  // Eight 16-beat phrases. Attenuate only phrases four and five by 6 dB,
  // with 120 ms ramps so the level change introduces no click.
  const phraseSeconds = (16 * 60) / bpm
  const startSeconds = excerptStartPhrase * phraseSeconds
  const start = Math.round(startSeconds * sampleRate)
  const length = Math.round(8 * phraseSeconds * sampleRate)
  if (start < 0 || start + length > pcm.length) throw new Error('示例曲片段越界')
  const excerpt = pcm.subarray(start, start + length)
  const grid = { bpm, firstBeatMs: firstBeatMs + (startSeconds - start / sampleRate) * 1000 }
  const gain = 10 ** (-6 / 20)
  const attenuated = excerpt.map((sample, index) => {
    const t = index / sampleRate - grid.firstBeatMs / 1000
    const weight = Math.max(
      0,
      Math.min(1, (t - 3 * phraseSeconds) / 0.12, (5 * phraseSeconds - t) / 0.12)
    )
    return sample * (1 + (gain - 1) * weight)
  })
  return { grid, excerpt, attenuated }
}

export const benchmarkEnergyDemos = async (output?: string) => {
  const tracks = []
  for (const track of demoTracks) {
    const pcm = await loadPcm(resolve('resources/demoMusic', track.fileName), track.sha256)
    const grid = { bpm: track.bpm, firstBeatMs: track.firstBeatMs }
    const clip = buildDriveComparison(pcm, track)
    tracks.push({
      ...track,
      original: await compareSongEnergy(pcm, grid),
      minus12Db: await compareSongEnergy(amplify(pcm, -12), grid),
      halfTempo: await compareSongEnergy(pcm, { ...grid, bpm: grid.bpm / 2 }),
      doubleTempo: await compareSongEnergy(pcm, { ...grid, bpm: grid.bpm * 2 }),
      minusOneBpm: await compareSongEnergy(pcm, { ...grid, bpm: grid.bpm - 1 }),
      plusOneBpm: await compareSongEnergy(pcm, { ...grid, bpm: grid.bpm + 1 }),
      halfBeatOffset: await compareSongEnergy(pcm, {
        ...grid,
        firstBeatMs: grid.firstBeatMs + 30000 / grid.bpm
      }),
      excerpt: await compareSongEnergy(clip.excerpt, clip.grid),
      excerptDip6Db: await compareSongEnergy(clip.attenuated, clip.grid)
    })
  }
  const report = JSON.stringify({ sampleRate, tracks }, null, 2) + '\n'
  if (output) await writeFile(output, report)
  else process.stdout.write(report)
}

export const benchmarkEnergyManifest = async (input: string, output: string, gainDb: number) => {
  const manifest: SongEnergyBenchmarkTrack[] = JSON.parse(await readFile(input, 'utf8'))
  if (!manifest.length || new Set(manifest.map((t) => t.sha256)).size !== manifest.length)
    throw new Error('清单为空或包含重复音频')
  const tracks = []
  for (const track of manifest) {
    const grid = buildEnergyBenchmarkGrid(track)
    if (!grid) throw new Error('无效拍网格 ' + track.label)
    const pcm = amplify(await loadPcm(track.filePath, track.sha256), gainDb)
    const comparison = await compareSongEnergy(pcm, {
      bpm: track.bpm,
      firstBeatMs: track.firstBeatSeconds * 1000,
      beatGridMapAudio: grid
    })
    tracks.push({
      label: track.label,
      sha256: track.sha256,
      gridSignature: grid.signature,
      bpm: track.bpm,
      duration: pcm.length / sampleRate,
      ...comparison
    })
  }
  await writeFile(output, JSON.stringify({ sampleRate, gainDb, tracks }, null, 2) + '\n')
}
