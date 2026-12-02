import type { SongEnergyKickDrive } from '../../src/main/workers/songEnergyKickDrive'
import { prepareConditionalKickPattern } from '../../src/main/workers/songEnergyKickPattern'

const summarize = (beats: SongEnergyKickDrive['beats']): SongEnergyKickDrive => ({
  beats,
  score: beats.reduce((sum, beat) => sum + beat.score, 0) / beats.length
})

export function compareConditionalKickDrive(samples: Float32Array, times: readonly number[]) {
  const pattern = prepareConditionalKickPattern(samples, times)
  if (!pattern) return null
  const { baseline, relaxed, offbeatWeight, repeatedSupport } = pattern
  if (!repeatedSupport) {
    return { baseline, relaxed, half: baseline, combined: baseline, offbeatWeight }
  }
  const halfBeats: SongEnergyKickDrive['beats'] = []
  const combinedBeats: SongEnergyKickDrive['beats'] = []
  baseline.beats.forEach(({ timeSeconds, score }, i) => {
    const supportedHalf = repeatedSupport(pattern.half, pattern.indices.get(timeSeconds)!)
    const withHalf = (on: number) => on + offbeatWeight * Math.max(0, supportedHalf - on)
    halfBeats.push({ timeSeconds, score: withHalf(score) })
    combinedBeats.push({ timeSeconds, score: withHalf(relaxed.beats[i].score) })
  })
  return {
    baseline,
    relaxed,
    half: summarize(halfBeats),
    combined: summarize(combinedBeats),
    offbeatWeight
  }
}
