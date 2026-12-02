import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridMapV2FromFixedGrid
} from '../../src/shared/songBeatGridMapV2'

export type SongEnergyBenchmarkTrack = {
  label: string
  filePath: string
  sha256: string
  firstBeatSeconds: number
  bpm: number
  gridP90ErrorMs: number | null
  beatTimesSeconds?: number[]
}

export const hashEnergyBenchmarkAudio = async (filePath: string) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

export const buildEnergyBenchmarkGrid = (reference: SongEnergyBenchmarkTrack) => {
  const beats = reference.beatTimesSeconds
  if (!beats) {
    return createSongBeatGridMapV2FromFixedGrid({
      bpm: reference.bpm,
      firstBeatMs: reference.firstBeatSeconds * 1000,
      downbeatBeatOffset: 0
    })
  }
  const lastInterval = beats[beats.length - 1] - beats[beats.length - 2]
  return createSongBeatGridMapV2FromClips(
    beats.map((time, index) => ({
      startSec: index === 0 ? 0 : time,
      anchorSec: time,
      bpm: 60 / (index + 1 < beats.length ? beats[index + 1] - time : lastInterval),
      downbeatBeatOffset: (4 - (index % 4)) % 4
    })),
    'analysis',
    { allowSingleClip: true }
  )
}

export const filterEnergyBenchmarkAudio = (
  ffmpeg: string,
  raw: Float32Array,
  sampleRate: number,
  filter: string
) => {
  const result = spawnSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-f',
      'f32le',
      '-ar',
      String(sampleRate),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-af',
      filter,
      '-f',
      'f32le',
      'pipe:1'
    ],
    {
      input: Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength),
      maxBuffer: raw.byteLength + 65536,
      windowsHide: true
    }
  )
  if (result.error || result.status !== 0 || result.stdout.length !== raw.byteLength)
    throw new Error(result.error?.message ?? '滤波输出长度或状态异常 ' + result.stderr.toString())
  return new Float32Array(result.stdout.buffer, result.stdout.byteOffset, raw.length)
}
