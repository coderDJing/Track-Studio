import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { buildSongEnergyBeatLinesFromMap } from '../src/main/workers/songEnergyBeatGrid'
import { measureGrooveAccentPositions } from './lib/songGrooveAccentPositions'
import {
  buildSongEnergyMelFrames,
  normalizeEnergyInputLevel
} from '../src/main/workers/songEnergyModel'
import {
  aggregateSongGrooveWindows,
  buildSongGrooveBeats,
  measureSongGroovePattern,
  SONG_GROOVE_WINDOW_BEATS,
  summarizeSongGroove
} from '../src/main/workers/songEnergyGroove'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  buildEnergyBenchmarkGrid,
  filterEnergyBenchmarkAudio,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'
import {
  measureRankedGroovePattern,
  scoreGrooveWithHalfLowInfluence
} from './lib/songGrooveRankCandidate'

const sampleRate = 16000
const measure = (raw: Float32Array, beats: number[], withAccents = false) => {
  const mel = buildSongEnergyMelFrames(normalizeEnergyInputLevel(raw).samples)
  const rhythm = buildSongGrooveBeats(mel, beats)
  const windows: { duration: number; v14: number; ranked: number; halfLow: number }[] = []
  for (let i = 0; i + SONG_GROOVE_WINDOW_BEATS < beats.length; i += SONG_GROOVE_WINDOW_BEATS) {
    const end = i + SONG_GROOVE_WINDOW_BEATS
    const cells = beats.slice(i, end).map((time) => rhythm.get(time)!)
    const baseline = measureSongGroovePattern(cells)
    const ranked = measureRankedGroovePattern(cells)
    if (!baseline || !ranked) throw new Error('无效的逐拍特征')
    windows.push({
      duration: beats[end] - beats[i],
      v14: baseline.regularity,
      ranked: ranked.regularity,
      halfLow: scoreGrooveWithHalfLowInfluence(baseline)
    })
  }
  const midpoint = windows.reduce((sum, w) => sum + w.duration, 0) / 2
  const median = (key: 'v14' | 'ranked' | 'halfLow') => {
    let total = 0
    const found = [...windows]
      .sort((a, b) => a[key] - b[key])
      .find((w) => (total += w.duration) >= midpoint)
    return found ? Math.round(found[key] * 100) : null
  }
  return {
    // The listening corpus contains eight bars followed by a variable release tail.
    accents: withAccents
      ? measureGrooveAccentPositions(
          beats.slice(0, Math.min(32, beats.length - 1)).map((t) => rhythm.get(t)!)
        )
      : undefined,
    windows: windows.length,
    v14: median('v14'),
    grooveV2:
      aggregateSongGrooveWindows(
        windows.map(({ duration, v14 }) => ({ duration, regularity: v14 }))
      ) ?? null,
    grooveV3: summarizeSongGroove(mel, beats) ?? null,
    ranked: median('ranked'),
    halfLow: median('halfLow')
  }
}

const run = async () => {
  const args = process.argv.slice(2)
  const withAccents = args[0] === '--eight-bar-accents'
  const [manifest, output, ffmpeg, filterReport] = withAccents ? args.slice(1) : args
  if (!output || Boolean(ffmpeg) !== Boolean(filterReport)) {
    throw new Error(
      '用法：tsx scripts/benchmark_song_groove_rank.ts [--eight-bar-accents] <manifest> <output> [<ffmpeg> <上轮受控评测结果>]'
    )
  }
  const tracks: (SongEnergyBenchmarkTrack & { group: string })[] = JSON.parse(
    await readFile(manifest, 'utf8')
  )
  const filters: Record<string, string> = filterReport
    ? JSON.parse(await readFile(filterReport, 'utf8')).masteringFilters
    : {}
  if (filterReport && (!filters.compression || !filters.eq)) throw new Error('缺少固定评测滤波器')
  const { decodeAudioFileNativePcm } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  if (!decodeAudioFileNativePcm) throw new Error('缺少解码器')
  const rows = []
  for (const track of tracks) {
    if ((await hashEnergyBenchmarkAudio(track.filePath)) !== track.sha256)
      throw new Error(track.label)
    const { pcmData, error } = decodeAudioFileNativePcm(track.filePath, null, null, sampleRate, 1)
    if (error || !pcmData?.byteLength) throw new Error(error ?? track.label)
    const raw = new Float32Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 4)
    const times = buildSongEnergyBeatLinesFromMap(
      buildEnergyBenchmarkGrid(track),
      raw.length / sampleRate
    )?.map((b) => b.sec)
    if (!times) throw new Error('网格无效 ' + track.label)
    const scores: Record<string, ReturnType<typeof measure>> = {
      original: measure(raw, times, withAccents)
    }
    for (const [variant, filter] of Object.entries(filters)) {
      scores[variant] = measure(filterEnergyBenchmarkAudio(ffmpeg, raw, sampleRate, filter), times)
    }
    if (filterReport) {
      scores.minus12 = measure(
        Float32Array.from(raw, (x) => x * 10 ** (-12 / 20)),
        times
      )
    }
    rows.push({ label: track.label, group: track.group, sha256: track.sha256, scores })
  }
  await writeFile(output, JSON.stringify(rows, null, 2) + '\n')
}
void run().catch((err: unknown) => {
  console.error(err)
  process.exitCode = 1
})
