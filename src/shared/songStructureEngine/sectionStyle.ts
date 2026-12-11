import { bassDynamicRange, presenceBuild, sectionLevels } from './bassDynamics'
import { rhythmicBuilds } from './drumBuilds'
import type { MultiplyAdd } from './dspKernels'
import { hasSteadyBassLift, type StructureMood } from './rhythmicStyle'
import type { TrackFeatures } from './trackFeatures'

function leadIns(beats: number[], offset: number, span: number) {
  const starts = [1],
    roles = [10]
  let previous = offset
  for (const beat of beats) {
    if (beat - previous > span) {
      starts.push(beat - span)
      roles.push(30)
    }
    starts.push(beat)
    roles.push(40)
    previous = beat
  }
  return { starts, roles }
}

export function sectionStyle(
  features: TrackFeatures,
  rises: number[],
  fma: MultiplyAdd
): { mood: StructureMood; accentDriven: boolean } {
  const { initialMood, clock, energy, timbre, masks } = features
  if (initialMood !== 'mid') return { mood: initialMood, accentDriven: initialMood === 'high' }
  if (hasSteadyBassLift(energy.peaks, energy.quarterPeaks))
    return { mood: 'high', accentDriven: true }
  const range = bassDynamicRange(energy.peaks, clock.position, fma)
  const duration = clock.frames / clock.rate
  const scaled = duration > 600
  const lower = scaled ? duration * 0.00417 : 1.5
  const upper = scaled ? duration * 0.00833 : 3
  const chorus = leadIns(rises, clock.position, 32)
  const { bassLevel } = sectionLevels(
    chorus.starts,
    energy.peaks,
    energy.peaks,
    clock.position,
    fma
  )
  let swells = 0
  for (let i = 0; i + 1 < chorus.starts.length; i++) {
    if (
      chorus.roles[i] === 30 &&
      presenceBuild(
        chorus.starts[i],
        chorus.starts[i + 1],
        bassLevel[i],
        timbre.presenceLevel,
        timbre.bassLevel
      ).accepted
    )
      swells++
  }
  const long = leadIns(rises, clock.position, 64)
  const { patterns } = rhythmicBuilds(long.starts, long.roles, masks.snare)
  const builds = patterns.filter(
    (p, i) => i > 0 && (p === 32 || (p === 33 && patterns[i - 1] !== 10))
  ).length
  if (
    range >= upper ||
    builds >= (scaled ? Math.trunc(duration * 0.00333) : 1) ||
    swells >= (scaled ? Math.trunc(duration * 0.00667) : 2)
  ) {
    return { mood: 'high', accentDriven: true }
  }
  return { mood: 'mid', accentDriven: range >= lower }
}
