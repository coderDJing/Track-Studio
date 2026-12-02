import { buildSongEnergyMelFrames } from '../../src/main/workers/songEnergyMel'
import {
  buildSongGrooveBeats,
  measureSongGroovePattern,
  type RhythmBeat
} from '../../src/main/workers/songEnergyGroove'
import { MAX_KICK_REGULARITY_BONUS } from './songEnergyKickRegularity'

export type { RhythmBeat } from '../../src/main/workers/songEnergyGroove'

export const buildSongEnergyRhythmBeats = (samples: Float32Array, beatTimes: readonly number[]) =>
  buildSongGrooveBeats(buildSongEnergyMelFrames(samples), beatTimes)

export const scoreSongEnergyRhythmPattern = (
  v13KickScore: number,
  beats: readonly RhythmBeat[]
) => {
  if (!Number.isFinite(v13KickScore)) return null
  const pattern = measureSongGroovePattern(beats)
  if (!pattern) return null
  const headroom = Math.max(0, Math.min(1, (75 - v13KickScore) / 25))
  const bonus = MAX_KICK_REGULARITY_BONUS * pattern.regularity * headroom
  return { bandScores: pattern.bandScores, bonus, kickScore: v13KickScore + bonus }
}
