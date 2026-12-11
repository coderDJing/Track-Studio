import { readTrackFeatures, type TrackFeatures } from './trackFeatures'
import { findSectionBoundaries } from './boundaries'
import { sectionStarts } from './sectionStarts'
import { endingBeat } from './endingBeat'
import { sectionLevels } from './bassDynamics'
import { danceSections } from './danceSections'
import { melodicRoles } from './melodicSections'
import { labelRepeatedSections } from './repeatedSections'
import { finalizeRoles } from './sectionRoles'
import { materializeSections } from './sectionResult'
import type { StructureKernels } from './dspKernels'

export function classifySections(f: TrackFeatures, dsp: StructureKernels) {
  const fma = dsp.structureFusedMultiplyAdd
  const boundaries = findSectionBoundaries(f, fma)
  const { mood } = boundaries.style
  const starts = sectionStarts(f, boundaries, fma)
  const end = endingBeat(starts, f)
  const { bassLevel, pulseLevel } = sectionLevels(
    starts,
    f.density,
    f.energy.peaks,
    f.clock.position,
    fma
  )
  const classified =
    mood === 'high'
      ? danceSections(f, boundaries, starts, end, pulseLevel, bassLevel)
      : {
          roles: labelRepeatedSections(f, starts, melodicRoles(f, starts, mood), dsp),
          fills: starts.map(() => 0),
          muted: starts.map(() => false),
          transitions: []
        }
  finalizeRoles(classified.roles, classified.fills, starts, end, mood === 'high', bassLevel)
  return materializeSections(
    mood,
    starts,
    end,
    classified.roles,
    classified.fills,
    classified.muted,
    classified.transitions
  )
}

export function analyzeStructure(...args: Parameters<typeof readTrackFeatures>) {
  const result = readTrackFeatures(...args)
  if (result.status === 'omitted') return result
  const { features } = result
  return {
    status: 'present',
    structure: classifySections(features, args[2]),
    grid: features.grid,
    rate: features.clock.rate,
    channels: result.channels,
    durationSec: features.clock.frames / features.clock.rate
  } as const
}
