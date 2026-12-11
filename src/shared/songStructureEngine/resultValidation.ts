import {
  structureAlgorithmVersion,
  structureFormatVersion,
  type ProjectedSection,
  type ProjectedStructure,
  type StructureAttempt,
  type StructureInputIdentity
} from './projection'
import {
  isMeasuredKind,
  isProductSectionKind,
  productSectionKind,
  sectionLabel
} from './sectionNames'

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const nonnegative = (v: unknown): v is number => finite(v) && v >= 0
const integer = (v: unknown): v is number => nonnegative(v) && Number.isSafeInteger(v)
const tempo = (v: unknown): v is number => integer(v) && v > 0 && v <= 65535

export function isStructureInput(value: unknown): value is StructureInputIdentity {
  if (!object(value)) return false
  return (
    integer(value.fileSize) &&
    finite(value.fileMtimeMs) &&
    typeof value.beatGridSignature === 'string' &&
    value.beatGridSignature.length > 0 &&
    (value.trackTempoHundredths === null || tempo(value.trackTempoHundredths)) &&
    nonnegative(value.timeBasisOffsetMs)
  )
}

export function sameStructureInput(a: StructureInputIdentity, b: StructureInputIdentity) {
  return (
    a.fileSize === b.fileSize &&
    a.fileMtimeMs === b.fileMtimeMs &&
    a.beatGridSignature === b.beatGridSignature &&
    a.trackTempoHundredths === b.trackTempoHundredths &&
    a.timeBasisOffsetMs === b.timeBasisOffsetMs
  )
}

function isSection(v: unknown): v is ProjectedSection {
  if (!object(v)) return false
  return (
    isProductSectionKind(v.kind) &&
    integer(v.variant) &&
    integer(v.theme) &&
    integer(v.startBeat) &&
    v.startBeat > 0 &&
    integer(v.endBeat) &&
    v.endBeat > v.startBeat &&
    nonnegative(v.startSec) &&
    nonnegative(v.endSec) &&
    v.endSec >= v.startSec &&
    integer(v.startDownbeatOrdinal) &&
    integer(v.endDownbeatOrdinal) &&
    v.endDownbeatOrdinal > v.startDownbeatOrdinal &&
    typeof v.fill === 'boolean' &&
    integer(v.transitionBeat) &&
    (v.fillStartSec === null || nonnegative(v.fillStartSec)) &&
    v.label === (v.variant ? v.kind + '_' + v.variant : v.kind) &&
    typeof v.drivingPulse === 'boolean' &&
    typeof v.rhythmicVariation === 'boolean' &&
    typeof v.risingTexture === 'boolean' &&
    Array.isArray(v.landmarks) &&
    [0, 1, 3].includes(v.landmarks.length) &&
    v.landmarks.every(integer)
  )
}

export function isProjectedStructure(v: unknown): v is ProjectedStructure {
  if (
    !object(v) ||
    v.formatVersion !== structureFormatVersion ||
    !integer(v.algorithmVersion) ||
    v.algorithmVersion !== structureAlgorithmVersion ||
    v.source !== 'algorithmic' ||
    !isStructureInput(v.input) ||
    v.beatGridSignature !== v.input.beatGridSignature ||
    !tempo(v.tempoHundredths) ||
    !integer(v.endBeat) ||
    !nonnegative(v.durationSec) ||
    v.durationSec <= 0 ||
    !['high', 'mid', 'low'].some((m) => m === v.mood)
  )
    return false
  const sections: unknown = v.sections
  if (!Array.isArray(sections) || !sections.length || !sections.every(isSection)) return false
  return sections.every((s, i) => s.endBeat === (sections[i + 1]?.startBeat ?? v.endBeat))
}

/** Early v3 caches used the engine's measured names. Their beat coordinates are identical. */
export function normalizeProjectedStructure(value: unknown): ProjectedStructure | undefined {
  if (isProjectedStructure(value)) return value
  if (
    !object(value) ||
    value.formatVersion !== structureFormatVersion ||
    !Array.isArray(value.sections)
  )
    return undefined
  const sections = value.sections.map((section: unknown) => {
    if (
      !object(section) ||
      !isMeasuredKind(section.kind) ||
      !integer(section.variant) ||
      section.label !== sectionLabel(section.kind, section.variant)
    )
      return section
    const kind = productSectionKind(section.kind)
    return { ...section, kind, label: sectionLabel(kind, section.variant) }
  })
  const normalized = { ...value, sections }
  return isProjectedStructure(normalized) ? normalized : undefined
}

export function isStructureAttempt(v: unknown): v is StructureAttempt {
  return (
    object(v) &&
    (v.status === 'omitted' || v.status === 'failed') &&
    v.formatVersion === structureFormatVersion &&
    v.algorithmVersion === structureAlgorithmVersion &&
    isStructureInput(v.input) &&
    typeof v.reason === 'string' &&
    v.reason.length > 0
  )
}
