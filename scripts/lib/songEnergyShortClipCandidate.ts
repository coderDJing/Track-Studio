import { FRAME_HOP_SIZE, SONG_ENERGY_MODEL_SAMPLE_RATE } from '../../src/main/workers/songEnergyMel'
import type { ShortClipEnergyEvidence } from '../../src/main/workers/songEnergyModel'

// Offline v14 comparison. Restore part of the total score only for active short clips.
// Keep the observed sustained-arousal estimate on its original 24-second denominator.
export const scoreShortEnergyClip = (evidence: ShortClipEnergyEvidence) => {
  const { frameRms, possiblePatches, windowPatches, activePatches, typicalScore, unroundedScore } =
    evidence
  const round = (score: number) => Math.max(0, Math.min(100, Math.round(score)))
  if (possiblePatches < 4 || possiblePatches >= windowPatches) return round(unroundedScore)
  const duration = (frameRms.length * FRAME_HOP_SIZE) / SONG_ENERGY_MODEL_SAMPLE_RATE
  const blocks = Math.max(1, Math.round(duration / 0.4))
  const levels: number[] = []
  for (let block = 0; block < blocks; block++) {
    const first = Math.floor((block * frameRms.length) / blocks)
    const last = Math.floor(((block + 1) * frameRms.length) / blocks)
    let power = 0
    for (let i = first; i < last; i++) power += frameRms[i] * frameRms[i]
    levels.push(Math.sqrt(power / (last - first)))
  }
  const threshold = Math.max(0.001, Math.max(...levels) * 0.1)
  const activeFraction = levels.filter((level) => level >= threshold).length / blocks
  const coverage = Math.max(0, 2 * activeFraction - 1)
  const missingFraction = 1 - possiblePatches / windowPatches
  const contribution = typicalScore * coverage * missingFraction * (activePatches / possiblePatches)
  return round(unroundedScore + 0.28 * contribution)
}
