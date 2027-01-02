import {
  createSongBeatGridRuntimeV2,
  projectSongBeatGridMapV2ToFixedGrid,
  type SongBeatGridMapV2
} from '../songBeatGridMapV2'
import { convertDynamicTimelineGridMapToAudio } from '../dynamicBeatGridCoordinates'

export type BarPosition = 1 | 2 | 3 | 4

export interface TimedBeat {
  /** Measured from the start of decoded audio. */
  timeMicros: number
  position: BarPosition
  bpm: number
}

export type StructureGridInput =
  | { kind: 'beats'; beats: readonly TimedBeat[]; trackBpm?: number }
  | { kind: 'timeline'; map: SongBeatGridMapV2; timeBasisOffsetMs: number; trackBpm?: number }

export interface AnalysisBeatGrid {
  tempoHundredths: number
  firstBeatMicros: number
  firstBeatMs: number
  firstBarPosition: BarPosition
  /** One-based distance to the next downbeat, including the current beat. */
  firstDownbeatPosition: BarPosition
  count: number
  /** Section and Fill beat numbers refer to this sequence. */
  beatSeconds: readonly number[]
  playbackOffsetSec: number
}

const positionToDownbeat = [1, 1, 4, 3, 2] as const

function tempoHundredths(bpm: number): number {
  const value = Math.round(bpm * 100)
  if (!Number.isSafeInteger(value) || value < 1 || value > 65535) {
    throw new RangeError('Analysis tempo is outside the supported range')
  }
  return value
}

function fromBeats(beats: readonly TimedBeat[], trackBpm?: number): AnalysisBeatGrid | null {
  if (!beats.length) return null
  const first = beats[0]
  const firstTempo = tempoHundredths(first.bpm)
  const tempo = trackBpm === undefined ? firstTempo : tempoHundredths(trackBpm)
  let previous = -1
  const beatSeconds = beats.map((beat) => {
    const localTempo = tempoHundredths(beat.bpm)
    if (localTempo !== firstTempo && trackBpm === undefined) {
      throw new Error('A variable-tempo beat sequence requires a track tempo')
    }
    if (
      !Number.isSafeInteger(beat.timeMicros) ||
      beat.timeMicros <= previous ||
      !Number.isInteger(beat.position) ||
      beat.position < 1 ||
      beat.position > 4
    ) {
      throw new Error('Invalid beat position or timestamp')
    }
    previous = beat.timeMicros
    return beat.timeMicros / 1_000_000
  })
  let firstBeatMicros = first.timeMicros
  let firstBeatMs = Math.trunc(firstBeatMicros / 1000)
  let firstDownbeatPosition = positionToDownbeat[first.position]
  const beatPeriodMs = 6_000_000 / tempo
  if (
    tempo !== firstTempo &&
    beats.length >= 8 &&
    firstBeatMs > beatPeriodMs &&
    firstBeatMs < 2 * beatPeriodMs
  ) {
    const step = Math.trunc(beatPeriodMs)
    firstBeatMs -= step
    if (step > 0) firstBeatMicros = firstBeatMs * 1000
    firstDownbeatPosition =
      firstDownbeatPosition === 1 ? 4 : ((firstDownbeatPosition - 1) as BarPosition)
  }
  return {
    tempoHundredths: tempo,
    firstBeatMicros,
    firstBeatMs,
    firstBarPosition: positionToDownbeat[firstDownbeatPosition],
    firstDownbeatPosition,
    count: beats.length,
    beatSeconds,
    playbackOffsetSec: 0
  }
}

export function trackTempo(map: SongBeatGridMapV2, durationSec: number): number {
  if (map.clips.every((clip) => clip.bpm === map.clips[0].bpm)) return map.clips[0].bpm
  let integral = 0
  for (const [index, clip] of map.clips.entries()) {
    const end = map.clips[index + 1]?.startSec ?? durationSec
    integral += (end - clip.startSec) * clip.bpm
  }
  return integral / durationSec
}

export function prepareStructureGrid(
  input: StructureGridInput,
  audioDurationSec: number
): AnalysisBeatGrid | null {
  if (input.kind === 'beats') return fromBeats(input.beats, input.trackBpm)
  if (!Number.isFinite(input.timeBasisOffsetMs) || input.timeBasisOffsetMs < 0) {
    throw new Error('The playback grid requires a valid audio time offset')
  }
  const playbackOffsetSec = input.timeBasisOffsetMs / 1000
  const conversion = convertDynamicTimelineGridMapToAudio({
    beatGridMap: input.map,
    audioDurationSec,
    timeBasisOffsetMs: input.timeBasisOffsetMs,
    timelineDurationSec: audioDurationSec + playbackOffsetSec
  })
  if (conversion.status === 'error') throw new Error(conversion.reason)
  const projection = projectSongBeatGridMapV2ToFixedGrid(conversion.map)
  if (!projection) throw new Error('Cannot locate the first audio beat')
  const runtime = createSongBeatGridRuntimeV2(conversion.map, audioDurationSec)
  if (!runtime) return null
  const firstBarPosition = (1 + ((4 - projection.downbeatBeatOffset) % 4)) as BarPosition
  const firstBeatMicros = Math.round(projection.firstBeatMs * 1000)
  return {
    tempoHundredths: tempoHundredths(
      input.trackBpm ?? trackTempo(conversion.map, audioDurationSec)
    ),
    firstBeatMicros,
    firstBeatMs: Math.trunc(firstBeatMicros / 1000),
    firstBarPosition,
    firstDownbeatPosition: positionToDownbeat[firstBarPosition],
    count: runtime.lines.length,
    beatSeconds: runtime.lines.map((line) => line.sec),
    playbackOffsetSec
  }
}
