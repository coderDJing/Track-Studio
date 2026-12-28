import {
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridRuntimeV2,
  normalizeSongBeatGridMapV2,
  type SongBeatGridMapV2
} from './songBeatGridMapV2'

export const DEFAULT_SONG_ENERGY_FRAME_SECONDS = 0.016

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

export type SongEnergyBeatLine = {
  sec: number
  beatOrdinal: number
}

export type SongEnergyBeatTimeline = {
  bpm?: number
  firstBeatMs?: number
  beatGridMapAudio?: SongBeatGridMapV2
  beatLines?: readonly SongEnergyBeatLine[]
}

export const buildSongEnergyBeatValues = (params: {
  frameRms: ArrayLike<number>
  lowBandRatios: ArrayLike<number>
  bpm?: number
  firstBeatMs?: number
  frameIntervalSec?: number
}): SongEnergyBeatValue[] | null => {
  const bpm = Number(params.bpm)
  const frameIntervalSec = params.frameIntervalSec ?? DEFAULT_SONG_ENERGY_FRAME_SECONDS
  if (
    !Number.isFinite(bpm) ||
    bpm <= 0 ||
    params.frameRms.length <= 0 ||
    params.lowBandRatios.length < params.frameRms.length ||
    !Number.isFinite(frameIntervalSec) ||
    frameIntervalSec <= 0
  ) {
    return null
  }
  const beatSeconds = 60 / bpm
  const firstBeatSeconds = Math.max(0, Number(params.firstBeatMs || 0) / 1000)
  const beatBuckets = new Map<number, { rms: number; low: number; count: number }>()
  for (let frameIndex = 0; frameIndex < params.frameRms.length; frameIndex += 1) {
    const frameSeconds = frameIndex * frameIntervalSec
    const beatIndex = Math.floor((frameSeconds - firstBeatSeconds) / beatSeconds)
    if (beatIndex < 0) continue
    const bucket = beatBuckets.get(beatIndex) || { rms: 0, low: 0, count: 0 }
    bucket.rms += Number(params.frameRms[frameIndex]) || 0
    bucket.low += Number(params.lowBandRatios[frameIndex]) || 0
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

export const buildSongEnergyBeatValuesFromLines = (params: {
  frameRms: ArrayLike<number>
  lowBandRatios: ArrayLike<number>
  beatLines: readonly SongEnergyBeatLine[]
  frameIntervalSec?: number
}): SongEnergyBeatValue[] | null => {
  const beatLines = params.beatLines
  const frameIntervalSec = params.frameIntervalSec ?? DEFAULT_SONG_ENERGY_FRAME_SECONDS
  if (beatLines.length < 2) return null
  if (
    params.frameRms.length <= 0 ||
    params.lowBandRatios.length !== params.frameRms.length ||
    !Number.isFinite(frameIntervalSec) ||
    frameIntervalSec <= 0
  ) {
    return null
  }
  const beatBuckets = new Map<number, { rms: number; low: number; count: number }>()
  let cursor = 0
  for (let frameIndex = 0; frameIndex < params.frameRms.length; frameIndex += 1) {
    const frameSeconds = frameIndex * frameIntervalSec
    if (frameSeconds < beatLines[0].sec) continue
    while (cursor + 1 < beatLines.length && beatLines[cursor + 1].sec <= frameSeconds) {
      cursor += 1
    }
    const beatOrdinal = beatLines[cursor].beatOrdinal
    const bucket = beatBuckets.get(beatOrdinal) || { rms: 0, low: 0, count: 0 }
    bucket.rms += Number(params.frameRms[frameIndex]) || 0
    bucket.low += Number(params.lowBandRatios[frameIndex]) || 0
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
  durationAudioSec: number,
  alignToGridPrecision = true
): number[] => {
  const map = createSongBeatGridMapV2FromFixedGrid({ ...grid, downbeatBeatOffset: 0 })
  const lines = buildSongEnergyBeatLinesFromMap(map, durationAudioSec)
  // Runtime grid lines are rounded to microseconds. Comparing raw milliseconds
  // divided by 1000 can otherwise exclude the anchor (e.g. 35.779 ms).
  const rawSec = grid.firstBeatMs / 1000
  const firstBeatSec = alignToGridPrecision ? Number(rawSec.toFixed(6)) : rawSec
  return lines?.filter((line) => line.sec >= firstBeatSec).map((line) => line.sec) ?? []
}

export const resolveSongEnergyBeatTimeline = (
  timeline: SongEnergyBeatTimeline,
  durationSec: number,
  allowGridless = false,
  alignToGridPrecision = true
): {
  beatLines?: readonly SongEnergyBeatLine[]
  beatTimes: number[]
  effectiveBpm?: number
  firstBeatMs?: number
} | null => {
  if (timeline.beatLines && timeline.beatLines.length >= 2) {
    const beatLines = timeline.beatLines
    const intervals = beatLines
      .slice(1)
      .map((line, index) => line.sec - beatLines[index].sec)
      .filter((dt) => dt > 0)
      .sort((a, b) => a - b)
    const medianBeatSec = intervals[Math.floor(intervals.length / 2)]
    const derivedBpm = medianBeatSec > 0 ? 60 / medianBeatSec : undefined
    return {
      beatLines,
      beatTimes: beatLines.map((line) => line.sec),
      effectiveBpm: timeline.bpm ?? derivedBpm,
      firstBeatMs: beatLines[0].sec * 1000
    }
  }
  if (timeline.beatGridMapAudio) {
    const dynamicBeatLines = buildSongEnergyBeatLinesFromMap(timeline.beatGridMapAudio, durationSec)
    if (!dynamicBeatLines) {
      throw new Error('dynamic song energy requires a full-length beat grid and decoded audio')
    }
    return {
      beatLines: dynamicBeatLines,
      beatTimes: dynamicBeatLines.map((line) => line.sec),
      effectiveBpm: resolveSongEnergyMapBpm(timeline.beatGridMapAudio) ?? timeline.bpm,
      firstBeatMs: timeline.firstBeatMs
    }
  }
  const fixedGrid = normalizeSongEnergyBeatGrid(timeline.bpm, timeline.firstBeatMs)
  if (!fixedGrid) {
    if (!allowGridless) return null
    return { beatTimes: [], effectiveBpm: timeline.bpm, firstBeatMs: timeline.firstBeatMs }
  }
  return {
    beatTimes: buildFixedSongEnergyBeatTimes(fixedGrid, durationSec, alignToGridPrecision),
    effectiveBpm: fixedGrid.bpm,
    firstBeatMs: fixedGrid.firstBeatMs
  }
}
