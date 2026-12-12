import { buildSongStructureAnalysisCore } from './songStructureAnalysis'
import {
  PHRASE_BARS,
  clamp01,
  isSameGridValue,
  normalizeStructureGrid,
  toFixedNumber,
  type BuildSongStructureInput,
  type SongStructureAnalysis as LegacySongStructureAnalysis,
  type SongStructureAnalysisSource,
  type SongStructureSection as LegacySongStructureSection,
  type SongStructureSectionKind as LegacySectionKind
} from './songStructureCommon'
import {
  normalizeProjectedStructure,
  isStructureAttempt,
  sameStructureInput
} from './songStructureEngine/resultValidation'
import {
  structureFormatVersion,
  structureAlgorithmVersion,
  type ProjectedStructure,
  type ProjectedSection,
  type StructureInputIdentity
} from './songStructureEngine/projection'
import type { ProductSectionKind } from './songStructureEngine/sectionNames'
import { normalizeSongBeatGridMap } from './songBeatGridMap'
import {
  createSongBeatGridMapV2FromFixedGrid,
  normalizeSongBeatGridMapV2
} from './songBeatGridMapV2'
import {
  SONG_STRUCTURE_V23_FORMAT_VERSION,
  type SongStructureAnalysisV23,
  type SongStructureSectionV23
} from './songStructureV23Common'

const LEGACY_SONG_STRUCTURE_FORMAT_VERSION = 1

export const CURRENT_SONG_STRUCTURE_ALGORITHM_VERSION = structureAlgorithmVersion
export const CURRENT_SONG_STRUCTURE_FORMAT_VERSION = structureFormatVersion

export type SongStructureSection =
  LegacySongStructureSection | SongStructureSectionV23 | ProjectedSection
export type SongStructureAnalysis =
  LegacySongStructureAnalysis | SongStructureAnalysisV23 | ProjectedStructure
export type SongStructureSectionKind = LegacySectionKind | ProductSectionKind

export const buildSongStructureAnalysis = (
  input: BuildSongStructureInput
): LegacySongStructureAnalysis | null => buildSongStructureAnalysisCore(input)

const normalizeSectionKind = (value: unknown): LegacySectionKind | null => {
  if (
    value === 'intro' ||
    value === 'groove' ||
    value === 'breakdown' ||
    value === 'build' ||
    value === 'drop' ||
    value === 'outro'
  ) {
    return value
  }
  return null
}

const normalizeStructureSource = (value: unknown): SongStructureAnalysisSource | undefined => {
  if (value === 'algorithmic') return 'algorithmic'
  return undefined
}

const normalizeLegacySongStructureSection = (value: unknown): LegacySongStructureSection | null => {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : null
  if (!input) return null
  const record = input as Partial<Record<keyof LegacySongStructureSection, unknown>>
  const kind = normalizeSectionKind(record.kind)
  const startSec = Number(record.startSec)
  const endSec = Number(record.endSec)
  if (!kind || !Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
    return null
  }
  return {
    startSec: toFixedNumber(Math.max(0, startSec), 3),
    endSec: toFixedNumber(Math.max(0, endSec), 3),
    startBar: Math.max(1, Math.floor(Number(record.startBar) || 1)),
    endBar: Math.max(1, Math.floor(Number(record.endBar) || 1)),
    phraseIndex: Math.max(0, Math.floor(Number(record.phraseIndex) || 0)),
    kind,
    confidence: toFixedNumber(clamp01(Number(record.confidence) || 0), 3),
    energy: toFixedNumber(clamp01(Number(record.energy) || 0), 3),
    low: toFixedNumber(clamp01(Number(record.low) || 0), 3),
    high: toFixedNumber(clamp01(Number(record.high) || 0), 3),
    novelty: toFixedNumber(clamp01(Number(record.novelty) || 0), 3)
  }
}

const normalizeV23SongStructureSection = (value: unknown): SongStructureSectionV23 | null => {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : null
  if (!input) return null
  const record = input as Partial<Record<keyof SongStructureSectionV23, unknown>>
  const kind = normalizeSectionKind(record.kind)
  const startSec = Number(record.startSec)
  const endSec = Number(record.endSec)
  const startDownbeatOrdinal = Number(record.startDownbeatOrdinal)
  const endDownbeatOrdinal = Number(record.endDownbeatOrdinal)
  if (
    !kind ||
    !Number.isFinite(startSec) ||
    !Number.isFinite(endSec) ||
    endSec <= startSec ||
    !Number.isInteger(startDownbeatOrdinal) ||
    !Number.isInteger(endDownbeatOrdinal) ||
    startDownbeatOrdinal < 0 ||
    endDownbeatOrdinal <= startDownbeatOrdinal
  ) {
    return null
  }
  return {
    startSec: toFixedNumber(Math.max(0, startSec), 3),
    endSec: toFixedNumber(Math.max(0, endSec), 3),
    startDownbeatOrdinal,
    endDownbeatOrdinal,
    kind,
    confidence: toFixedNumber(clamp01(Number(record.confidence) || 0), 3),
    energy: toFixedNumber(clamp01(Number(record.energy) || 0), 3),
    low: toFixedNumber(clamp01(Number(record.low) || 0), 3),
    high: toFixedNumber(clamp01(Number(record.high) || 0), 3),
    novelty: toFixedNumber(clamp01(Number(record.novelty) || 0), 3)
  }
}

export const normalizeSongStructureAnalysis = (
  value: unknown
): SongStructureAnalysis | undefined => {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : null
  if (!input) return undefined
  const projected = normalizeProjectedStructure(input)
  if (projected) return projected
  const record = input as Record<string, unknown>
  const formatVersion =
    record.formatVersion === undefined
      ? LEGACY_SONG_STRUCTURE_FORMAT_VERSION
      : Math.floor(Number(record.formatVersion) || 0)
  const algorithmVersion = Math.floor(Number(record.algorithmVersion) || 0)
  const durationSec = Number(record.durationSec)
  if (
    formatVersion === SONG_STRUCTURE_V23_FORMAT_VERSION &&
    algorithmVersion > 0 &&
    Number.isFinite(durationSec) &&
    durationSec > 0
  ) {
    const beatGridSignature =
      typeof record.beatGridSignature === 'string' && record.beatGridSignature.trim()
        ? record.beatGridSignature.trim()
        : ''
    const sections = Array.isArray(record.sections)
      ? record.sections
          .map((section) => normalizeV23SongStructureSection(section))
          .filter((section): section is SongStructureSectionV23 => section !== null)
      : []
    if (!beatGridSignature || sections.length <= 0) return undefined
    return {
      formatVersion: SONG_STRUCTURE_V23_FORMAT_VERSION,
      algorithmVersion,
      source: 'algorithmic',
      durationSec: toFixedNumber(durationSec, 3),
      beatGridSignature,
      sections
    }
  }
  const grid = normalizeStructureGrid(record)
  const sections = Array.isArray(record.sections)
    ? record.sections
        .map((section) => normalizeLegacySongStructureSection(section))
        .filter((section): section is LegacySongStructureSection => section !== null)
    : []
  if (
    formatVersion !== LEGACY_SONG_STRUCTURE_FORMAT_VERSION ||
    algorithmVersion <= 0 ||
    !grid ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    sections.length <= 0
  ) {
    return undefined
  }
  return {
    formatVersion,
    algorithmVersion,
    source: normalizeStructureSource(record.source),
    durationSec: toFixedNumber(durationSec, 3),
    bpm: grid.bpm,
    firstBeatMs: grid.firstBeatMs,
    barBeatOffset: grid.barBeatOffset,
    beatGridSignature:
      typeof record.beatGridSignature === 'string' && record.beatGridSignature.trim()
        ? record.beatGridSignature.trim()
        : undefined,
    phraseBars: PHRASE_BARS,
    sections
  }
}

type SongStructureAnalysisInfo =
  | {
      songStructure?: unknown
      structureAttempt?: unknown
      timeBasisOffsetMs?: unknown
      bpm?: unknown
      firstBeatMs?: unknown
      barBeatOffset?: unknown
      beatGridMap?: unknown
    }
  | null
  | undefined

const hasMatchingSongStructureGrid = (
  info: SongStructureAnalysisInfo,
  structure: SongStructureAnalysis
) => {
  if (!('bpm' in structure)) {
    const beatGridMap = normalizeSongBeatGridMapV2(info?.beatGridMap, { allowSingleClip: true })
    if (!beatGridMap || structure.beatGridSignature !== beatGridMap.signature) return false
    if ('input' in structure && typeof info?.timeBasisOffsetMs === 'number') {
      return structure.input.timeBasisOffsetMs === info.timeBasisOffsetMs
    }
    return true
  }
  const currentMap = normalizeSongBeatGridMapV2(info?.beatGridMap, { allowSingleClip: true })
  if (currentMap && !structure.beatGridSignature) {
    if (currentMap.clips.length !== 1) return false
    const migrated = createSongBeatGridMapV2FromFixedGrid({
      bpm: structure.bpm,
      firstBeatMs: structure.firstBeatMs,
      downbeatBeatOffset: structure.barBeatOffset % 4,
      source: currentMap.source
    })
    return migrated?.signature === currentMap.signature
  }
  const beatGridMap = normalizeSongBeatGridMap(info?.beatGridMap)
  if (beatGridMap) {
    return structure.beatGridSignature === beatGridMap.signature
  }
  if (structure.beatGridSignature) return false
  const grid = normalizeStructureGrid(info)
  if (!grid) return false
  return (
    isSameGridValue(grid.bpm, structure.bpm, 0.0001) &&
    isSameGridValue(grid.firstBeatMs, structure.firstBeatMs, 0.001) &&
    isSameGridValue(grid.barBeatOffset, structure.barBeatOffset, 0)
  )
}

export function resolveUsableSongStructure(info: SongStructureAnalysisInfo) {
  const structure = normalizeSongStructureAnalysis(info?.songStructure)
  return structure && hasMatchingSongStructureGrid(info, structure) ? structure : undefined
}
export const hasUsableSongStructureAnalysis = (info: SongStructureAnalysisInfo) =>
  !!resolveUsableSongStructure(info)

export const isCurrentStructureVersion = (
  result: Pick<SongStructureAnalysis, 'formatVersion' | 'algorithmVersion'>
) =>
  result.formatVersion === CURRENT_SONG_STRUCTURE_FORMAT_VERSION &&
  result.algorithmVersion === CURRENT_SONG_STRUCTURE_ALGORITHM_VERSION

export const hasCurrentSongStructureAnalysis = (
  info: SongStructureAnalysisInfo,
  expected?: StructureInputIdentity
) => {
  const structure = resolveUsableSongStructure(info)
  return (
    !!structure &&
    isCurrentStructureVersion(structure) &&
    (!expected || ('input' in structure && sameStructureInput(structure.input, expected)))
  )
}

// 补缺只看结果是否仍可用。升级算法不会使同一拍网格上的旧段落失效。
export function resolveCompletedStructureAnalysis(info: SongStructureAnalysisInfo) {
  const attempt = info?.structureAttempt
  if (isStructureAttempt(attempt)) {
    const grid = normalizeSongBeatGridMapV2(info?.beatGridMap, { allowSingleClip: true })
    if (
      attempt.input.beatGridSignature === grid?.signature &&
      (typeof info?.timeBasisOffsetMs !== 'number' ||
        attempt.input.timeBasisOffsetMs === info.timeBasisOffsetMs)
    ) {
      return attempt.status === 'omitted' ? attempt : undefined
    }
  }
  return resolveUsableSongStructure(info)
}

export function hasCompletedStructureAnalysis(
  info: SongStructureAnalysisInfo,
  expected?: StructureInputIdentity
) {
  const result = resolveCompletedStructureAnalysis(info)
  return (
    !!result && (!expected || ('input' in result && sameStructureInput(result.input, expected)))
  )
}
