import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  analyzeSongEnergyWithModel,
  type SongEnergyScoreContributions
} from '../src/main/workers/songEnergyModel'
import {
  buildEnergyBenchmarkGrid,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'

// Fixture directories contain SHA-keyed pairs of full-length, sample-aligned 16 kHz mono f32le
// renders and a sidecar identifying both files. Beat maps come from the source recording.
type Variant = 'drums' | 'bass'
type PairMetadata = { sha256: string; pcmSha256: Record<Variant, string> }
type Track = SongEnergyBenchmarkTrack & { group: string }

async function score(track: Track, pcmData: Float32Array) {
  const grid = buildEnergyBenchmarkGrid(track)
  assert.ok(grid, '缺少有效拍网')
  let contributions: SongEnergyScoreContributions | undefined
  let kick: number | undefined
  let unrounded: number | undefined
  const result = await analyzeSongEnergyWithModel({
    pcmData,
    sampleRate: 16000,
    channels: 1,
    bpm: track.bpm,
    firstBeatMs: track.firstBeatSeconds * 1000,
    beatGridMapAudio: grid,
    onScoreContributions: (value) => {
      contributions = value
    },
    onShortClipEvidence: (value) => {
      unrounded = value.unroundedScore
    },
    onLowFrequencyEvidence: (_, value) => {
      kick = value
    }
  })
  assert.ok(result && contributions && unrounded !== undefined && kick !== undefined)
  assert.ok(Math.abs(Object.values(contributions).reduce((a, b) => a + b, 0) - unrounded) < 1e-8)
  assert.equal(Math.round(unrounded), result.energyScore)
  return {
    version: result.energyAlgorithmVersion,
    energy: result.energyScore,
    unrounded,
    kick,
    groove: result.analysis.grooveScore,
    contributions
  }
}

async function run() {
  const [roster, input, output] = process.argv.slice(2)
  if (!roster || !input || !output)
    throw new Error(
      '用法：tsx scripts/benchmark_song_energy_remixes.ts <曲目清单.json> <配对渲染目录> <结果.json>'
    )
  const tracks: Track[] = JSON.parse(await readFile(roster, 'utf8'))
  assert.ok(tracks.length && new Set(tracks.map((t) => t.sha256)).size === tracks.length)
  const rows = []
  for (const track of tracks) {
    assert.match(track.sha256, /^[0-9a-f]{64}$/)
    const prefix = join(input, track.sha256)
    const meta: PairMetadata = JSON.parse(await readFile(prefix + '.json', 'utf8'))
    assert.equal(meta.sha256, track.sha256)
    const load = async (variant: Variant) => {
      const bytes = await readFile(prefix + '-' + variant + '.pcm')
      assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.pcmSha256[variant])
      assert.ok(bytes.length > 0 && bytes.length % 4 === 0)
      return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
    }
    const drums = await load('drums')
    const bass = await load('bass')
    assert.equal(drums.length, bass.length, '两个版本的长度不同')
    rows.push({
      sha256: track.sha256,
      label: track.label,
      group: track.group,
      drums: await score(track, drums),
      bass: await score(track, bass)
    })
  }
  await writeFile(output, JSON.stringify(rows, null, 2) + '\n')
}

void run().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
