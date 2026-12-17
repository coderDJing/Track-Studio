import {
  SONG_GROOVE_WINDOW_BEATS,
  aggregateSongGrooveWindows,
  buildAlignedSongGrooveBeats as buildSharedAlignedGrooveBeats,
  buildSongGrooveBeats as buildSharedGrooveBeats,
  estimateGrooveGridOffset as estimateSharedGrooveGridOffset,
  measureSongGroovePattern,
  summarizeAlignedSongGroove,
  type RhythmBeat
} from '../../shared/songEnergyRhythm'
import { FRAME_HOP_SIZE, MEL_BAND_COUNT, SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

type WorkerMelInput = {
  frames: ArrayLike<number>
  frameCount: number
  melBandCount?: number
  frameIntervalSec?: number
}

export {
  SONG_GROOVE_WINDOW_BEATS,
  aggregateSongGrooveWindows,
  measureSongGroovePattern,
  summarizeAlignedSongGroove,
  type RhythmBeat
}

const WORKER_FRAME_SECONDS = FRAME_HOP_SIZE / SONG_ENERGY_MODEL_SAMPLE_RATE

export const estimateGrooveGridOffset = (
  onsets: Float64Array,
  beats: readonly number[],
  frameIntervalSec = WORKER_FRAME_SECONDS
): number => estimateSharedGrooveGridOffset(onsets, beats, frameIntervalSec)

export const buildSongGrooveBeats = (
  mel: WorkerMelInput,
  beatTimes: readonly number[]
): Map<number, RhythmBeat> =>
  buildSharedGrooveBeats(
    {
      frames: mel.frames,
      frameCount: mel.frameCount,
      melBandCount: mel.melBandCount ?? MEL_BAND_COUNT,
      frameIntervalSec: mel.frameIntervalSec ?? WORKER_FRAME_SECONDS
    },
    beatTimes
  )

export const buildAlignedSongGrooveBeats = (mel: WorkerMelInput, sourceBeats: readonly number[]) =>
  buildSharedAlignedGrooveBeats(
    {
      frames: mel.frames,
      frameCount: mel.frameCount,
      melBandCount: mel.melBandCount ?? MEL_BAND_COUNT,
      frameIntervalSec: mel.frameIntervalSec ?? WORKER_FRAME_SECONDS
    },
    sourceBeats
  )

export const summarizeSongGroove = (
  mel: WorkerMelInput,
  sourceBeats: readonly number[]
): number | undefined => {
  if (sourceBeats.length <= SONG_GROOVE_WINDOW_BEATS) return undefined
  return summarizeAlignedSongGroove(buildAlignedSongGrooveBeats(mel, sourceBeats))
}
