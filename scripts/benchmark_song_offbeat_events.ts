import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { SongAnalysisAudioDecoderBinding } from '../src/main/workers/songAnalysisAudioDecoder'
import {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  normalizeSongEnergyBeatGrid
} from '../src/main/workers/songEnergyBeatGrid'
import {
  analyzeSongEnergyKickDrive,
  KICK_FRAME_MS,
  prepareSongEnergyKickDrive,
  type SongEnergyKickDrive
} from '../src/main/workers/songEnergyKickDrive'
import {
  buildSongEnergyMelFrames,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from '../src/main/workers/songEnergyMel'
import { normalizeEnergyInputLevel } from '../src/main/workers/songEnergyModel'
import {
  buildEnergyBenchmarkGrid,
  hashEnergyBenchmarkAudio,
  type SongEnergyBenchmarkTrack
} from './lib/songEnergyBenchmarkInputs'
import {
  extractOffbeatEnvelopes,
  offbeatMelBandEdges,
  offbeatMelFrameEdges
} from './lib/songEnergyOffbeatEnvelope'

type KickAnnotations = { sha256: string; modelSHA: string; events: { kick: number[] } }
const tolerance = 0.045
const rate = SONG_ENERGY_MODEL_SAMPLE_RATE

function matchKickTimes(midpoints: number[], events: number[]) {
  assert.ok(events.every((t, i) => Number.isFinite(t) && (i === 0 || t >= events[i - 1])))
  let first = 0
  return midpoints.map((time) => {
    while (first < events.length && events[first] < time - tolerance) first++
    let nearest: number | null = null
    for (let i = first; i < events.length && events[i] <= time + tolerance; i++) {
      const offset = events[i] - time
      if (nearest === null || Math.abs(offset) < Math.abs(nearest)) nearest = offset
    }
    return nearest
  })
}

const byTime = (result: SongEnergyKickDrive | null) =>
  new Map(result?.beats.map(({ timeSeconds, score }) => [timeSeconds, score]))

function measure(samples: Float32Array, beatTimes: number[], kickEvents: number[]) {
  assert.ok(beatTimes.length >= 2)
  const midpoints = beatTimes.map((time, i) => {
    const interval = i + 1 < beatTimes.length ? beatTimes[i + 1] - time : time - beatTimes[i - 1]
    return time + interval / 2
  })
  const labels = matchKickTimes(midpoints, kickEvents)
  // Event-centred scores diagnose timing errors. Labels never enter the extracted envelopes.
  const offsets = Int8Array.from(labels, (d) => Math.round(((d ?? 0) * 1000) / KICK_FRAME_MS))
  const prepared = prepareSongEnergyKickDrive(samples, midpoints)
  assert.ok(prepared)
  const normal = byTime(prepared.score())
  const before = byTime(prepared.score({ contrastReference: 'before-onset' }))
  const centered = byTime(prepared.score({ offsets }))
  const centeredBefore = byTime(prepared.score({ offsets, contrastReference: 'before-onset' }))
  const onbeats = byTime(analyzeSongEnergyKickDrive(samples, beatTimes))
  const slots = []
  for (const [i, time] of midpoints.entries()) {
    const on = onbeats.get(beatTimes[i])
    const off = normal.get(time)
    if (on === undefined || off === undefined) continue
    slots.push({
      beat: beatTimes[i],
      midpoint: time,
      on,
      off,
      before: before.get(time)!,
      centered: centered.get(time)!,
      centeredBefore: centeredBefore.get(time)!,
      kickOffset: labels[i]
    })
  }
  assert.ok(slots.length)
  const mel = buildSongEnergyMelFrames(normalizeEnergyInputLevel(samples).samples)
  const features = extractOffbeatEnvelopes(
    mel,
    slots.map((s) => s.midpoint)
  )
  return { slots, features }
}

async function run() {
  const [roster, annotations, output] = process.argv.slice(2)
  if (!output)
    throw new Error(
      '用法：tsx scripts/benchmark_song_offbeat_events.ts <roster.json> <转录目录> <输出目录>'
    )
  const tracks: SongEnergyBenchmarkTrack[] = JSON.parse(await readFile(roster, 'utf8'))
  assert.ok(tracks.length && tracks.length === new Set(tracks.map((t) => t.sha256)).size)
  const { decodeAudioFileNativePcm } = createRequire(import.meta.url)(
    'rust_package'
  ) as SongAnalysisAudioDecoderBinding
  assert.ok(decodeAudioFileNativePcm)
  await mkdir(output, { recursive: true })
  assert.notEqual(await realpath(output), await realpath(annotations), '输出目录必须与转录目录分开')
  let modelSHA: string | undefined
  for (const track of tracks) {
    assert.match(track.sha256, /^[a-f0-9]{64}$/)
    assert.equal(await hashEnergyBenchmarkAudio(track.filePath), track.sha256)
    const sidecar: KickAnnotations = JSON.parse(
      await readFile(join(annotations, track.sha256 + '.json'), 'utf8')
    )
    assert.equal(track.sha256, sidecar.sha256)
    assert.match(sidecar.modelSHA, /^[a-f0-9]{64}$/)
    modelSHA ??= sidecar.modelSHA
    assert.equal(modelSHA, sidecar.modelSHA)
    const { pcmData, error } = decodeAudioFileNativePcm(track.filePath, null, null, rate, 1)
    assert.ok(!error && pcmData?.byteLength, error ?? track.label)
    const samples = new Float32Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 4)
    const duration = samples.length / rate
    const fixed = normalizeSongEnergyBeatGrid(track.bpm, track.firstBeatSeconds * 1000)
    const times = track.beatTimesSeconds
      ? buildSongEnergyBeatLinesFromMap(buildEnergyBenchmarkGrid(track), duration)?.map(
          (x) => x.sec
        )
      : fixed && buildFixedSongEnergyBeatTimes(fixed, duration)
    assert.ok(times)
    const { slots, features } = measure(samples, times, sidecar.events.kick)
    const prefix = join(output, track.sha256)
    const bytes = Buffer.from(features.buffer, features.byteOffset, features.byteLength)
    const featuresSha256 = createHash('sha256').update(bytes).digest('hex')
    await writeFile(prefix + '.f32', bytes)
    await writeFile(
      prefix + '.json',
      JSON.stringify({ sha256: track.sha256, modelSHA, featuresSha256, slots })
    )
  }
  await writeFile(
    join(output, 'manifest.json'),
    JSON.stringify(
      {
        modelSHA,
        tolerance,
        bandEdges: offbeatMelBandEdges,
        frameEdges: offbeatMelFrameEdges,
        tracks: tracks.map((t) => t.sha256)
      },
      null,
      2
    ) + '\n'
  )
}
void run().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
