import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  normalizeSongEnergyBeatGrid
} from '../src/main/workers/songEnergyBeatGrid'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import { SONG_ENERGY_MODEL_SAMPLE_RATE } from '../src/main/workers/songEnergyMel'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'
import { compareConditionalKickDrive } from './lib/songEnergyConditionalKick'

type Window = { startSeconds: number; endSeconds: number }
type Pair = { strongStartSeconds: number; weakStartSeconds: number; v13: number }
type Entry = {
  track: SongEnergyBenchmarkTrack
  genre: string
  cohort: string
  phrases: Window[]
  pairs: Pair[]
}
const methods = ['baseline', 'relaxed', 'half', 'combined'] as const
const rank = (gap: number) => (Math.abs(gap) <= 1e-8 ? 0.5 : Number(gap > 0))

async function main() {
  const [input, output, cohort] = process.argv.slice(2)
  if (!input || !output)
    throw Error(
      'Usage: tsx scripts/benchmark_song_conditional_kick.ts <roster.json> <report.json> [cohort]'
    )
  const roster: Entry[] = JSON.parse(await readFile(input, 'utf8'))
  const { decodeAudioFileNativePcm: decode } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decode) throw Error('Missing native PCM decoder')
  const tracks = []
  for (const entry of roster) {
    if (cohort && entry.cohort !== cohort) continue
    const t = entry.track
    if ((await hashEnergyBenchmarkAudio(t.filePath)) !== t.sha256)
      throw Error('Audio identity mismatch: ' + t.label)
    const { pcmData, error } = decode(t.filePath, null, null, SONG_ENERGY_MODEL_SAMPLE_RATE, 1)
    if (!pcmData?.byteLength || error) throw Error('PCM decode failed: ' + t.label)
    const x = new Float32Array(
      pcmData.buffer,
      pcmData.byteOffset,
      pcmData.byteLength / Float32Array.BYTES_PER_ELEMENT
    )
    const seconds = x.length / SONG_ENERGY_MODEL_SAMPLE_RATE
    const fixedGrid = normalizeSongEnergyBeatGrid(t.bpm, t.firstBeatSeconds * 1000)
    const times = t.beatTimesSeconds
      ? buildSongEnergyBeatLinesFromMap(buildEnergyBenchmarkGrid(t), seconds)?.map((b) => b.sec)
      : fixedGrid && buildFixedSongEnergyBeatTimes(fixedGrid, seconds)
    if (!times) throw Error('Missing beat grid: ' + t.label)
    const started = performance.now()
    const result = compareConditionalKickDrive(x, times)
    const kickMs = performance.now() - started
    if (!result) throw Error('Missing kick curve: ' + t.label)
    const means = new Map<number, number[]>()
    const starts = new Set(entry.pairs.flatMap((p) => [p.strongStartSeconds, p.weakStartSeconds]))
    for (const ph of entry.phrases) {
      if (!starts.has(ph.startSeconds)) continue
      const ids = result.baseline.beats.flatMap((b, i) =>
        b.timeSeconds >= ph.startSeconds - 0.001 && b.timeSeconds < ph.endSeconds - 0.001 ? [i] : []
      )
      if (ids.length !== 16) throw Error('Incomplete phrase: ' + t.label)
      means.set(
        ph.startSeconds,
        methods.map((m) => ids.reduce((s, i) => s + result[m].beats[i].score, 0) / ids.length)
      )
    }
    const pairs = entry.pairs.map((p) => {
      const a = means.get(p.strongStartSeconds)
      const b = means.get(p.weakStartSeconds)
      if (!a || !b) throw Error('Reference phrase missing: ' + t.label)
      const credit = a.map((v, i) => rank(v - b[i]))
      if (credit[0] !== p.v13) throw Error('Archived baseline mismatch: ' + t.label)
      return { strong: p.strongStartSeconds, weak: p.weakStartSeconds, credit }
    })
    tracks.push({
      label: t.label,
      sha256: t.sha256,
      genre: entry.genre,
      cohort: entry.cohort,
      seconds,
      kickMs,
      offbeatWeight: result.offbeatWeight,
      pairs
    })
  }
  if (!tracks.length) throw Error('No matching tracks in roster')
  await writeFile(output, JSON.stringify({ methods, tracks }) + '\n')
}
void main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
