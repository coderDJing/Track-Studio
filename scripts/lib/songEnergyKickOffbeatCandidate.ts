import { getSteadyOffbeatWeight } from '../../src/main/workers/songEnergyKickPattern'
import {
  analyzeSongEnergyKickDrive,
  type SongEnergyKickDrive
} from '../../src/main/workers/songEnergyKickDrive'

export { getSteadyOffbeatWeight }

type OffbeatComparison = {
  fixed: SongEnergyKickDrive
  strongestAttack: SongEnergyKickDrive
  repeated: SongEnergyKickDrive
  repeatedFill: SongEnergyKickDrive
  steady: SongEnergyKickDrive
  steadyEnvelope?: SongEnergyKickDrive
  steadyOffbeatWeight: number
  matchedWeight: SongEnergyKickDrive
  meanWeight: number
}

// Require a hit on both sides at the same spacing. The current offbeat cannot supply
// its own evidence of repetition. Missing neighbours contribute no support.
const repetitionWeight = (scores: readonly (number | undefined)[], index: number) => {
  let support = 0
  for (const lag of [1, 2, 4]) {
    support = Math.max(support, Math.min(scores[index - lag] ?? 0, scores[index + lag] ?? 0))
  }
  return support / 200
}

const summarize = (beats: SongEnergyKickDrive['beats']): SongEnergyKickDrive => ({
  beats,
  score: beats.reduce((sum, beat) => sum + beat.score, 0) / beats.length
})

// Keep the full-beat attack/contrast window on both grids. Dividing the beat interval
// in two would also move the reference used to distinguish a transient from sustained bass.
export const compareKickOffbeatWeights = (
  samples: Float32Array,
  beatTimes: readonly number[],
  original: SongEnergyKickDrive,
  predictOffbeats?: (midpoints: readonly number[]) => Float64Array
): OffbeatComparison => {
  const originalOnly = {
    fixed: original,
    strongestAttack: original,
    repeated: original,
    repeatedFill: original,
    steady: original,
    ...(predictOffbeats ? { steadyEnvelope: original } : {}),
    steadyOffbeatWeight: 0,
    matchedWeight: original,
    meanWeight: 0
  }
  if (beatTimes.length < 2 || !original.beats.length) return originalOnly
  const last = beatTimes.length - 1
  const midpoints = beatTimes.map((time, i) => {
    const interval = i < last ? beatTimes[i + 1] - time : time - beatTimes[i - 1]
    return time + interval / 2
  })
  const shifted = analyzeSongEnergyKickDrive(samples, midpoints)
  if (!shifted) return originalOnly
  const midpointScores = new Map(shifted.beats.map((beat) => [beat.timeSeconds, beat.score]))
  const offbeats = midpoints.map((time) => midpointScores.get(time))
  const indices = new Map(beatTimes.map((time, i) => [time, i]))
  const aligned = original.beats.map(({ timeSeconds, score }) => {
    const i = indices.get(timeSeconds)
    const offbeat = i === undefined ? undefined : offbeats[i]
    const weight = i === undefined || offbeat === undefined ? 0 : repetitionWeight(offbeats, i)
    return { timeSeconds, score, offbeat, weight }
  })
  const available = aligned.filter((beat) => beat.offbeat !== undefined)
  if (!available.length) return originalOnly
  const meanWeight = available.reduce((sum, beat) => sum + beat.weight, 0) / available.length
  const blend = (constant?: number) =>
    summarize(
      aligned.map(({ timeSeconds, score, offbeat, weight }) => {
        if (offbeat === undefined) return { timeSeconds, score }
        const w = constant ?? weight
        return { timeSeconds, score: (1 - w) * score + w * offbeat }
      })
    )
  const repeatedFill = summarize(
    aligned.map(({ timeSeconds, score, offbeat, weight }) => ({
      timeSeconds,
      score: score + weight * Math.max(0, (offbeat ?? score) - score)
    }))
  )
  const steadyOffbeatWeight = getSteadyOffbeatWeight(aligned)
  let steadyEnvelope: SongEnergyKickDrive | undefined
  if (predictOffbeats) {
    steadyEnvelope = original
    if (steadyOffbeatWeight > 0) {
      const predicted = predictOffbeats(midpoints)
      if (predicted.length !== midpoints.length) throw new Error('Missing offbeat predictions')
      steadyEnvelope = summarize(
        aligned.map(({ timeSeconds, score, offbeat }) => {
          const i = indices.get(timeSeconds)
          if (offbeat === undefined || i === undefined) return { timeSeconds, score }
          const extra = Math.max(0, predicted[i] - score)
          return { timeSeconds, score: score + steadyOffbeatWeight * extra }
        })
      )
    }
  }
  return {
    fixed: blend(0.5),
    strongestAttack: summarize(
      aligned.map(({ timeSeconds, score, offbeat }) => ({
        timeSeconds,
        score: Math.max(score, offbeat ?? score)
      }))
    ),
    repeated: blend(),
    repeatedFill,
    steady: steadyOffbeatWeight === 0 ? original : blend(steadyOffbeatWeight),
    steadyOffbeatWeight,
    ...(steadyEnvelope ? { steadyEnvelope } : {}),
    matchedWeight: blend(meanWeight),
    meanWeight
  }
}

export const scoreKickWithOffbeats = (
  samples: Float32Array,
  beatTimes: readonly number[],
  original: SongEnergyKickDrive
) => compareKickOffbeatWeights(samples, beatTimes, original).fixed
