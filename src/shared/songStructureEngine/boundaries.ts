import { boundaryEvidence } from './boundaryEvidence'
import { anchorBeats } from './boundaryAnchors'
import { sectionCandidates } from './sectionCandidates'
import { contrastBoundaries } from './contrastBoundaries'
import { brillianceProfile, brillianceTransitions } from './brillianceChanges'
import { bassBreaks, spectralReturns, tonalChanges } from './bandTransitions'
import { openingBoundary } from './openingBoundary'
import { sectionStyle } from './sectionStyle'
import type { TrackFeatures } from './trackFeatures'
import type { MultiplyAdd } from './dspKernels'

export function findSectionBoundaries(f: TrackFeatures, fma: MultiplyAdd) {
  const entrance = openingBoundary(f)
  const style = sectionStyle(f, entrance.changes.beats, fma)
  const evidence = boundaryEvidence(f)
  const anchors = anchorBeats(entrance.seed, entrance.changes.beats, evidence)
  const candidates = sectionCandidates(anchors, evidence)
  const contrast = contrastBoundaries(f, entrance, style.accentDriven)
  const breaks = bassBreaks(f.timbre.bassStrength.slice(0, f.clock.count), contrast.mid)
  const brilliance = brillianceProfile(f.timbre.brilliance, f.clock.count, f.clock.position)
  return {
    entrance,
    style,
    anchors,
    candidates,
    contrast,
    brilliance,
    bassBreaks: breaks.bars,
    brillianceChanges: brillianceTransitions(brilliance.values, breaks.active),
    tonalChanges: tonalChanges(f.density),
    spectralReturns: spectralReturns(f.spectra.relativePeaks)
  }
}
export type SectionBoundaries = ReturnType<typeof findSectionBoundaries>
