import type { StructureKernels } from '../../../../shared/songStructureEngine/dspKernels'
import { sumBands } from '../../../../shared/songStructureEngine/dspKernels'
import { sectionLevels } from '../../../../shared/songStructureEngine/bassDynamics'
import { classifySections } from '../../../../shared/songStructureEngine/analyze'
import {
  readTrackFeatures,
  type TrackFeatures
} from '../../../../shared/songStructureEngine/trackFeatures'
import type { MeasuredStructure } from '../../../../shared/songStructureEngine/sectionResult'
import type { TimedBeat } from '../../../../shared/songStructureEngine/beatGridInput'
import { normalizeCamelotKey } from '../../../../shared/keyDisplay'
import { createUsbPhraseDocument, encodeUsbPhraseTag } from '../usbAnlzPhrase'

const normal = (x: number) => (Math.abs(x) < 2 ** -1022 ? 0 : x)

function highChanges(starts: number[], pulse: number[]) {
  if (starts.length <= 2) return 0
  const levels = pulse.map(normal)
  const peak = Math.max(...levels) || 0.003
  const inverse = normal(1 / peak)
  // The original divides blocks of eight and multiplies the tail by the reciprocal.
  const full = levels.length - (levels.length % 8)
  const relative = levels.map((v, i) => normal(i < full ? v / peak : v * inverse) || 0.003)
  const mean = sumBands(relative) / relative.length
  let rising = relative[1] < relative[2]
  let previous = relative[1]
  let changes = 0
  for (let i = 2; i < starts.length - 1; i++) {
    if (starts[i + 1] - starts[i] < 16 && relative[i] <= 0.65 * mean) continue
    if (rising ? relative[i] <= relative[i + 1] : relative[i] >= relative[i + 1]) continue
    rising = !rising
    if (Math.abs(relative[i] - previous) >= 0.3) changes++
    previous = relative[i]
  }
  return Number(changes >= 3)
}

function melodicChanges(starts: number[], density: number[]) {
  if (starts.length <= 2) return 0
  const cuts = starts.slice()
  const last = cuts.length - 1
  cuts[last] = Math.min(density.length, cuts[last])
  const levels = cuts.slice(0, last).map((beat, i) => {
    const n = cuts[i + 1] - beat + 1
    // In this branch the first beat of the next section is included in the average.
    if (n <= 0 || beat < 1 || cuts[i + 1] > density.length) return 0
    return sumBands(density, beat - 1, cuts[i + 1]) / n
  })
  let first = 1
  let threshold = 0.09
  let mean = last > 2 ? sumBands(levels, 1, last - 1) / (last - 2) : 0
  if (levels[1] < 0.5 * mean) {
    mean = last > 2 ? sumBands(levels, 2, last) / (last - 2) : 0
    if (cuts.length > 3) {
      first = 2
      threshold = 0.075
    }
  }
  const deviations = []
  for (let i = first; i < last - 1; i++) {
    if (cuts[i + 1] - cuts[i] > 16 || levels[i] > 0.7 * mean) {
      deviations.push(Math.abs(mean - levels[i]))
    }
  }
  return Number(deviations.length > 0 && sumBands(deviations) / deviations.length >= threshold)
}

function pssiByte28(features: TrackFeatures, structure: MeasuredStructure, dsp: StructureKernels) {
  const starts = structure.sections.map((segment) => segment.startBeat)
  if (structure.mood !== 'high') return melodicChanges(starts, features.density)
  const { pulseLevel } = sectionLevels(
    starts,
    features.density,
    features.energy.peaks,
    features.clock.position,
    dsp.structureFusedMultiplyAdd
  )
  return highChanges(starts, pulseLevel)
}

// With joint analysis the new key is not yet available when Phrase starts.
// Phrase-only analysis can use the key already held by the collection.
type PhraseKeyInput = { mode: 'analyze' } | { mode: 'existing'; key: string }

export function createPhrase(
  beats: TimedBeat[],
  audio: { samples: Int16Array; rate: number; channels: number },
  dsp: StructureKernels,
  keyInput: PhraseKeyInput,
  tempo: number
) {
  if (!beats.length) return undefined
  const result = readTrackFeatures({ kind: 'beats', beats, trackBpm: tempo }, () => audio, dsp)
  if (result.status === 'omitted') return undefined
  const structure = classifySections(result.features, dsp)
  const doc = createUsbPhraseDocument(structure)
  doc.header = Buffer.alloc(32)
  doc.header[28] = pssiByte28(result.features, structure, dsp)
  const minor = keyInput.mode === 'existing' && normalizeCamelotKey(keyInput.key).endsWith('A')
  doc.header[29] = minor ? 0 : 1
  return encodeUsbPhraseTag(doc)
}
