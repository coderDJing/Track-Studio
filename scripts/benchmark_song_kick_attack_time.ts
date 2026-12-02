import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  normalizeSongEnergyBeatGrid
} from '../src/main/workers/songEnergyBeatGrid'
import { prepareSongEnergyKickDrive, KICK_FRAME_MS } from '../src/main/workers/songEnergyKickDrive'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'

type Pair = { strongStartSeconds: number; weakStartSeconds: number; v13: number }
type LockedTrack = {
  label: string
  sha256: string
  group?: string
  comparison: { details: Pair[] }
}
type Reference = SongEnergyBenchmarkTrack & {
  phrases: { startSeconds: number; endSeconds: number }[]
}
type Vector = { delete(): void }
type Engine = {
  arrayToVector(x: Float32Array): Vector
  LogAttackTime(
    x: Vector,
    sampleRate: number,
    start: number,
    end: number
  ): { attackStart: number; attackStop: number }
}
const readJson = async <T>(p: string): Promise<T> => JSON.parse(await readFile(p, 'utf8'))
const rank = (a: number, b: number) => (Math.abs(a - b) <= 1e-8 ? 0.5 : a > b ? 1 : 0)
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length

// Measure the local 35–150 Hz RMS envelope from 48 ms before to 96 ms after the grid beat.
// Truncated attacks carry no penalty. The weight drops from 1 at 16 ms to 0.5 at 64 ms.
const attackWeight = (power: Float64Array, time: number, e: Engine) => {
  const beat = Math.round((time * 1000) / KICK_FRAME_MS)
  const begin = beat - 48 / KICK_FRAME_MS
  const end = beat + 96 / KICK_FRAME_MS
  if (begin < 0 || end >= power.length) return 1
  const env = Float32Array.from({ length: end - begin }, (_, k) =>
    Math.sqrt(Math.max(0, power[begin + k + 1] - power[begin + k]))
  )
  const peak = Math.max(...env)
  if (peak <= 0 || env[0] >= peak * 0.2 || env.indexOf(peak) === env.length - 1) return 1
  const vec = e.arrayToVector(env)
  try {
    const { attackStart, attackStop } = e.LogAttackTime(vec, 1000 / KICK_FRAME_MS, 0.2, 0.9)
    const duration = (attackStop - attackStart) * 1000
    if (!Number.isFinite(duration) || duration < 0) throw new Error('起音时间无效')
    return 1 - 0.5 * Math.max(0, Math.min(1, (duration - 16) / 48))
  } finally {
    vec.delete()
  }
}

async function run() {
  const [lockedPath, houseReferences, essentiaDir, output] = process.argv.slice(2)
  if (!output)
    throw new Error(
      '用法：tsx scripts/benchmark_song_kick_attack_time.ts <locked-report> <house-reference> <essentia.js-dir> <output>'
    )
  const req = createRequire(import.meta.url)
  const lib = req(resolve(essentiaDir)) as {
    Essentia: new (w: unknown) => Engine
    EssentiaWASM: unknown
  }
  const engine = new lib.Essentia(lib.EssentiaWASM)
  const { decodeAudioFileNativePcm } = req('rust_package') as SongAnalysisAudioDecoderBinding
  if (!decodeAudioFileNativePcm) throw new Error('缺少 PCM 解码器')
  const locked = await readJson<{
    tracks: LockedTrack[]
    bassControls: { reference: string; tracks: LockedTrack[] }[]
  }>(lockedPath)
  const cohorts = [
    ...locked.bassControls.map((b) => ({ ...b, historical: true })),
    {
      reference: houseReferences,
      tracks: locked.tracks.filter((t) => t.group === 'house'),
      historical: false
    }
  ]
  const results = []
  for (const cohort of cohorts) {
    const refs = new Map((await readJson<Reference[]>(cohort.reference)).map((r) => [r.sha256, r]))
    const tracks = []
    for (const t of cohort.tracks) {
      if (!t.comparison.details.length) continue
      const r = refs.get(t.sha256)
      if (!r || (await hashEnergyBenchmarkAudio(r.filePath)) !== r.sha256)
        throw new Error('音频身份不符：' + t.label)
      const { pcmData, error } = decodeAudioFileNativePcm(r.filePath, null, null, 16000, 1)
      if (error || !pcmData?.byteLength) throw new Error(error ?? t.label)
      const pcm = new Float32Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 4)
      const duration = pcm.length / 16000
      const fixed = normalizeSongEnergyBeatGrid(r.bpm, r.firstBeatSeconds * 1000)
      const beats =
        r.beatTimesSeconds || cohort.historical
          ? buildSongEnergyBeatLinesFromMap(buildEnergyBenchmarkGrid(r), duration)?.map(
              (b) => b.sec
            )
          : fixed && buildFixedSongEnergyBeatTimes(fixed, duration)
      const prepared = beats && prepareSongEnergyKickDrive(pcm, beats)
      const baseline = prepared && prepared.score()
      if (!baseline || !prepared) throw new Error('节拍不可用：' + t.label)
      const scores = baseline.beats.map((b) => ({
        ...b,
        adjusted: b.score * attackWeight(prepared.lowPower, b.timeSeconds, engine)
      }))
      const times = new Set(
        t.comparison.details.flatMap((p) => [p.strongStartSeconds, p.weakStartSeconds])
      )
      const phrases = new Map(
        r.phrases
          .filter((p) => times.has(p.startSeconds))
          .map((p) => {
            const window = scores.filter(
              (b) => b.timeSeconds >= p.startSeconds - 0.001 && b.timeSeconds < p.endSeconds - 0.001
            )
            if (window.length !== 16) throw new Error('对照窗口缺失：' + t.label)
            return [
              p.startSeconds,
              {
                original: mean(window.map((b) => b.score)),
                candidate: mean(window.map((b) => b.adjusted))
              }
            ]
          })
      )
      const pairs = t.comparison.details.map((p) => {
        const a = phrases.get(p.strongStartSeconds),
          b = phrases.get(p.weakStartSeconds)
        if (!a || !b || rank(a.original, b.original) !== p.v13)
          throw new Error('偏离锁定的基线：' + t.label)
        return { ...p, attack: rank(a.candidate, b.candidate), strong: a, weak: b }
      })
      tracks.push({ label: t.label, sha256: t.sha256, pairs })
    }
    results.push({ reference: cohort.reference, tracks })
  }
  await writeFile(
    output,
    JSON.stringify(
      { thresholds: [0.2, 0.9], fullWeightMs: 16, halfWeightMs: 64, cohorts: results },
      null,
      2
    ) + '\n'
  )
}
void run().catch((err: unknown) => {
  console.error(err)
  process.exitCode = 1
})
