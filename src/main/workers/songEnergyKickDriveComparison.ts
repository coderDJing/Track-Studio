import { normalizeSongEnergyScore } from '../../shared/songEnergy'
import {
  KICK_FRAME_MS,
  KICK_FRAME_SAMPLES,
  prepareSongEnergyKickDrive
} from './songEnergyKickDrive'
import { buildKickPercussiveWeights } from './songEnergyKickHpss'
import { estimateKickPhaseOffsets } from './songEnergyKickPhase'

export const compareSongEnergyKickDrive = (
  samples: Float32Array,
  beatTimesSeconds: readonly number[]
) => {
  const prepared = prepareSongEnergyKickDrive(samples, beatTimesSeconds)
  if (!prepared) return null
  const current = prepared.score()
  if (!current) return null
  const offsets = estimateKickPhaseOffsets(prepared.beatFrames, prepared.widePower)
  const phase = prepared.score({ offsets })
  const phaseHpss = prepared.score({
    offsets,
    attackWeight: buildKickPercussiveWeights(samples, KICK_FRAME_SAMPLES)
  })
  if (!phase || !phaseHpss) return null
  return {
    current,
    phase,
    phaseHpss,
    estimatedOffsetsMs: Array.from(offsets, (frames) => frames * KICK_FRAME_MS)
  }
}

// Historical offline estimate of the low-frequency substitution in the final v12 score.
export const buildSongEnergyKickDriveCandidateScore = (
  v12Score: number,
  v12LowFrequencyScore: number,
  kickDriveScore: number
) => normalizeSongEnergyScore(v12Score + (kickDriveScore - v12LowFrequencyScore) * 0.034)
