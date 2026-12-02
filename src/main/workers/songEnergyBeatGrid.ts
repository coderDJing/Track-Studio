import {
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridRuntimeV2,
  normalizeSongBeatGridMapV2,
  type SongBeatGridMapV2
} from '../../shared/songBeatGridMapV2'
import { FRAME_HOP_SIZE, SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

export const normalizeSongEnergyBeatGrid = (
  bpmValue: unknown,
  firstBeatMsValue: unknown
): { bpm: number; firstBeatMs: number } | null => {
  const bpm = Number(bpmValue)
  const firstBeatMs = Number(firstBeatMsValue)
  if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(firstBeatMs)) return null
  const beatIntervalMs = 60_000 / bpm
  if (!Number.isFinite(beatIntervalMs) || beatIntervalMs <= 0) return null
  const projectedFirstBeatMs =
    firstBeatMs < 0
      ? firstBeatMs + Math.ceil(-firstBeatMs / beatIntervalMs) * beatIntervalMs
      : firstBeatMs
  return {
    bpm: Number(bpm.toFixed(6)),
    firstBeatMs: Number(Math.max(0, projectedFirstBeatMs).toFixed(3))
  }
}

export type SongEnergyBeatValue = {
  beatIndex: number
  rms: number
  low: number
}

export const buildSongEnergyBeatValues = (params: {
  frameRms: readonly number[]
  lowBandRatios: readonly number[]
  bpm?: number
  firstBeatMs?: number
}): SongEnergyBeatValue[] | null => {
  const bpm = Number(params.bpm)
  if (!Number.isFinite(bpm) || bpm <= 0 || params.frameRms.length <= 0) return null
  const beatSeconds = 60 / bpm
  const firstBeatSeconds = Math.max(0, Number(params.firstBeatMs || 0) / 1000)
  const beatBuckets = new Map<number, { rms: number; low: number; count: number }>()
  for (let frameIndex = 0; frameIndex < params.frameRms.length; frameIndex += 1) {
    const frameSeconds = (frameIndex * FRAME_HOP_SIZE) / SONG_ENERGY_MODEL_SAMPLE_RATE
    const beatIndex = Math.floor((frameSeconds - firstBeatSeconds) / beatSeconds)
    if (beatIndex < 0) continue
    const bucket = beatBuckets.get(beatIndex) || { rms: 0, low: 0, count: 0 }
    bucket.rms += params.frameRms[frameIndex]
    bucket.low += params.lowBandRatios[frameIndex]
    bucket.count += 1
    beatBuckets.set(beatIndex, bucket)
  }
  const beatValues = Array.from(beatBuckets.entries())
    .sort(([left], [right]) => left - right)
    .map(([beatIndex, bucket]) => ({
      beatIndex,
      rms: bucket.rms / Math.max(1, bucket.count),
      low: bucket.low / Math.max(1, bucket.count)
    }))
  return beatValues.length >= 32 ? beatValues : null
}

export type SongEnergyBeatLine = {
  sec: number
  beatOrdinal: number
}

/**
 * Dynamic 网格：按完整 audio 拍线（ordinal）分桶，而不是用单一 BPM 反推节拍序号。
 * 帧时间单调递增，因此游标只需单向推进。
 */
export const buildSongEnergyBeatValuesFromLines = (params: {
  frameRms: readonly number[]
  lowBandRatios: readonly number[]
  beatLines: readonly SongEnergyBeatLine[]
}): SongEnergyBeatValue[] | null => {
  const beatLines = params.beatLines
  if (beatLines.length < 2) return null
  if (params.frameRms.length <= 0 || params.lowBandRatios.length !== params.frameRms.length) {
    return null
  }
  const beatBuckets = new Map<number, { rms: number; low: number; count: number }>()
  let cursor = 0
  for (let frameIndex = 0; frameIndex < params.frameRms.length; frameIndex += 1) {
    const frameSeconds = (frameIndex * FRAME_HOP_SIZE) / SONG_ENERGY_MODEL_SAMPLE_RATE
    if (frameSeconds < beatLines[0].sec) continue
    while (cursor + 1 < beatLines.length && beatLines[cursor + 1].sec <= frameSeconds) {
      cursor += 1
    }
    const beatOrdinal = beatLines[cursor].beatOrdinal
    const bucket = beatBuckets.get(beatOrdinal) || { rms: 0, low: 0, count: 0 }
    bucket.rms += params.frameRms[frameIndex]
    bucket.low += params.lowBandRatios[frameIndex]
    bucket.count += 1
    beatBuckets.set(beatOrdinal, bucket)
  }
  const beatValues = Array.from(beatBuckets.entries())
    .sort(([left], [right]) => left - right)
    .map(([beatIndex, bucket]) => ({
      beatIndex,
      rms: bucket.rms / Math.max(1, bucket.count),
      low: bucket.low / Math.max(1, bucket.count)
    }))
  return beatValues.length >= 32 ? beatValues : null
}

export const buildSongEnergyBeatLinesFromMap = (
  beatGridMapAudio: unknown,
  durationAudioSec: number
): SongEnergyBeatLine[] | null => {
  const map = normalizeSongBeatGridMapV2(beatGridMapAudio, { allowSingleClip: true })
  if (!map || !Number.isFinite(durationAudioSec) || durationAudioSec <= 0) return null
  const runtime = createSongBeatGridRuntimeV2(map, durationAudioSec)
  if (!runtime) return null
  const beatLines = runtime.lines.map((line) => ({ sec: line.sec, beatOrdinal: line.beatOrdinal }))
  return beatLines.length >= 2 ? beatLines : null
}

export const resolveSongEnergyMapBpm = (beatGridMapAudio: unknown): number | undefined => {
  const map: SongBeatGridMapV2 | null = normalizeSongBeatGridMapV2(beatGridMapAudio, {
    allowSingleClip: true
  })
  if (!map) return undefined
  const values = map.clips.map((clip) => clip.bpm).filter((bpm) => Number.isFinite(bpm) && bpm > 0)
  if (!values.length) return undefined
  return values.sort((left, right) => left - right)[Math.floor(values.length / 2)]
}

export const buildFixedSongEnergyBeatTimes = (
  grid: { bpm: number; firstBeatMs: number },
  durationAudioSec: number
): number[] => {
  const map = createSongBeatGridMapV2FromFixedGrid({ ...grid, downbeatBeatOffset: 0 })
  const lines = buildSongEnergyBeatLinesFromMap(map, durationAudioSec)
  const firstBeatSec = grid.firstBeatMs / 1000
  return lines?.filter((line) => line.sec >= firstBeatSec).map((line) => line.sec) ?? []
}
