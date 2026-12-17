import {
  getSteadyOffbeatWeight,
  prepareConditionalKickPatternFromEnvelope,
  type SongEnergyKickDrive
} from '../../shared/songEnergyRhythm'
import { buildKickPowerEnvelope } from './songEnergyKickDrive'
import { SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

export { getSteadyOffbeatWeight }

export function prepareConditionalKickPattern(
  samples: Float32Array,
  times: readonly number[],
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
) {
  return prepareConditionalKickPatternFromEnvelope(
    buildKickPowerEnvelope(samples, sampleRate),
    times
  )
}

export const analyzeSongEnergyRelaxedKickDrive = (
  samples: Float32Array,
  times: readonly number[],
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
): SongEnergyKickDrive | null =>
  prepareConditionalKickPattern(samples, times, sampleRate)?.relaxed ?? null
