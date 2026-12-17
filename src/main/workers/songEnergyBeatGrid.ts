import {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  buildSongEnergyBeatValues as buildSharedBeatValues,
  buildSongEnergyBeatValuesFromLines as buildSharedBeatValuesFromLines,
  normalizeSongEnergyBeatGrid,
  resolveSongEnergyMapBpm,
  type SongEnergyBeatLine,
  type SongEnergyBeatValue
} from '../../shared/songEnergyBeatGrid'
import { FRAME_HOP_SIZE, SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

export {
  buildFixedSongEnergyBeatTimes,
  buildSongEnergyBeatLinesFromMap,
  normalizeSongEnergyBeatGrid,
  resolveSongEnergyMapBpm,
  type SongEnergyBeatLine,
  type SongEnergyBeatValue
}

const WORKER_FRAME_SECONDS = FRAME_HOP_SIZE / SONG_ENERGY_MODEL_SAMPLE_RATE

export const buildSongEnergyBeatValues = (params: {
  frameRms: readonly number[]
  lowBandRatios: readonly number[]
  bpm?: number
  firstBeatMs?: number
}): SongEnergyBeatValue[] | null =>
  buildSharedBeatValues({ ...params, frameIntervalSec: WORKER_FRAME_SECONDS })

export const buildSongEnergyBeatValuesFromLines = (params: {
  frameRms: readonly number[]
  lowBandRatios: readonly number[]
  beatLines: readonly SongEnergyBeatLine[]
}): SongEnergyBeatValue[] | null =>
  buildSharedBeatValuesFromLines({ ...params, frameIntervalSec: WORKER_FRAME_SECONDS })
