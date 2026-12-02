import { readFile, writeFile } from 'node:fs/promises'

type DrumEventPhrase = {
  sha256: string
  startSeconds: number
  classes: Record<'kick' | 'snare', { onBeatIndices: number[] }>
}

type PairedTrack = {
  label: string
  sha256: string
  comparison: {
    details: {
      strongStartSeconds: number
      weakStartSeconds: number
      v13: number
      groove: number
    }[]
  }
}

const BEATS_PER_PHRASE = 16

const estimatePulse = (indices: readonly number[], period: number) => {
  const counts = Array<number>(period).fill(0)
  for (const index of new Set(indices)) {
    if (!Number.isInteger(index) || index < 0 || index >= BEATS_PER_PHRASE) {
      throw new Error(`节拍编号无效：${index}`)
    }
    counts[index % period] += 1
  }
  const peak = Math.max(...counts)
  const opportunities = BEATS_PER_PHRASE / period
  if (peak < opportunities / 2) return 0
  const otherMean = (counts.reduce((sum, count) => sum + count, 0) - peak) / (period - 1)
  return (peak - otherMean) / opportunities
}

const measurePhrase = (phrase: DrumEventPhrase) => {
  const kick = estimatePulse(phrase.classes.kick.onBeatIndices, 2)
  const snare = estimatePulse(phrase.classes.snare.onBeatIndices, 4)
  return { kick, snare, combined: (kick + snare) / 2 }
}

const rank = (first: number, second: number) =>
  Math.abs(first - second) <= 1e-8 ? 0.5 : first > second ? 1 : 0

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, 'utf8')) as T

const run = async () => {
  const [benchmarkPath, auditPath, outputPath] = process.argv.slice(2)
  if (!benchmarkPath || !auditPath || !outputPath) {
    throw new Error(
      '用法：pnpm exec tsx scripts/benchmark_song_half_time_drum_events.ts <benchmark.json> <adtof.json> <report.json>'
    )
  }
  const [benchmark, audit] = await Promise.all([
    readJson<{ tracks: PairedTrack[] }>(benchmarkPath),
    readJson<{ phrases: DrumEventPhrase[]; onBeatToleranceMs: number }>(auditPath)
  ])
  const eventKey = (sha: string, time: number) => `${sha}:${time}`
  const scores = new Map(
    audit.phrases.map((phrase) => [
      eventKey(phrase.sha256, phrase.startSeconds),
      measurePhrase(phrase)
    ])
  )
  const tracks = benchmark.tracks
    .filter((track) => track.comparison.details.length > 0)
    .map((track) => {
      const pairs = track.comparison.details.map((pair) => {
        const stronger = scores.get(eventKey(track.sha256, pair.strongStartSeconds))
        const weaker = scores.get(eventKey(track.sha256, pair.weakStartSeconds))
        if (!stronger || !weaker) throw new Error(`缺少 ADTOF 事件：${track.label}`)
        return {
          ...pair,
          kick: rank(stronger.kick, weaker.kick),
          snare: rank(stronger.snare, weaker.snare),
          combined: rank(stronger.combined, weaker.combined)
        }
      })
      return { label: track.label, sha256: track.sha256, pairs }
    })
  const keys = ['v13', 'groove', 'kick', 'snare', 'combined'] as const
  const trackMeanAccuracy = Object.fromEntries(
    keys.map((key) => [
      key,
      tracks.length
        ? tracks.reduce(
            (sum, track) =>
              sum + track.pairs.reduce((wins, pair) => wins + pair[key], 0) / track.pairs.length,
            0
          ) / tracks.length
        : null
    ])
  )
  const output = {
    tracksAnalyzed: benchmark.tracks.length,
    tracksWithPairs: tracks.length,
    pairs: tracks.reduce((sum, track) => sum + track.pairs.length, 0),
    phrasesWithEvents: audit.phrases.length,
    kickPeriodBeats: 2,
    snarePeriodBeats: 4,
    onBeatToleranceMs: audit.onBeatToleranceMs,
    trackMeanAccuracy,
    tracks
  }
  await writeFile(outputPath, JSON.stringify(output, null, 2) + '\n', 'utf8')
  process.stdout.write(JSON.stringify({ ...output, tracks: undefined }) + '\n')
}

void run().catch((error: unknown) => {
  process.stderr.write(String(error) + '\n')
  process.exitCode = 1
})
