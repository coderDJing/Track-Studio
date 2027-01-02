import type { SongBeatGridMapV2 } from '../songBeatGridMapV2'
import type { AnalysisBeatGrid } from './beatGridInput'
import type { MeasuredSection, MeasuredStructure } from './sectionResult'
import type { StructureMood } from './rhythmicStyle'

import { productSectionKind, sectionLabel, type ProductSectionKind } from './sectionNames'

export const structureFormatVersion = 3
export const structureAlgorithmVersion = 34

export interface StructureInputIdentity {
  fileSize: number
  fileMtimeMs: number
  beatGridSignature: string
  /** Null selects the duration-weighted tempo of the audio-domain grid. */
  trackTempoHundredths: number | null
  timeBasisOffsetMs: number
}

export function structureIdentity(
  stat: { size: number; mtimeMs: number },
  map: SongBeatGridMapV2,
  offset: number,
  trackBpm?: number
): StructureInputIdentity {
  return {
    fileSize: stat.size,
    fileMtimeMs: stat.mtimeMs,
    beatGridSignature: map.signature,
    trackTempoHundredths:
      map.clips.length > 1 && trackBpm !== undefined ? Math.round(trackBpm * 100) : null,
    timeBasisOffsetMs: offset
  }
}

export interface ProjectedSection extends Omit<MeasuredSection, 'kind'> {
  kind: ProductSectionKind
  startSec: number
  endSec: number
  fillStartSec: number | null
  startDownbeatOrdinal: number
  endDownbeatOrdinal: number
}

export interface ProjectedStructure {
  formatVersion: typeof structureFormatVersion
  algorithmVersion: typeof structureAlgorithmVersion
  source: 'algorithmic'
  durationSec: number
  beatGridSignature: string
  input: StructureInputIdentity
  tempoHundredths: number
  mood: StructureMood
  endBeat: number
  sections: ProjectedSection[]
}

export type StructureAttempt =
  | {
      status: 'omitted'
      formatVersion: 3
      algorithmVersion: typeof structureAlgorithmVersion
      input: StructureInputIdentity
      reason: string
    }
  | {
      status: 'failed'
      formatVersion: 3
      algorithmVersion: typeof structureAlgorithmVersion
      input: StructureInputIdentity
      reason: string
    }

const millis = (seconds: number) => Number(seconds.toFixed(3))

export function projectStructure(
  structure: MeasuredStructure,
  grid: AnalysisBeatGrid,
  audioDuration: number,
  input: StructureInputIdentity
): ProjectedStructure {
  const beats = grid.beatSeconds
  if (!beats.length) throw new Error('A measured section requires a beat timeline')
  const last = beats.length - 1
  const tail = last ? Math.max(0.05, beats[last] - beats[last - 1]) : 6000 / grid.tempoHundredths
  const playback = (beat: number) => {
    const i = beat - 1
    const audio = i <= last ? beats[i] : beats[last] + (i - last) * tail
    return millis(Math.max(0, Math.min(audioDuration, audio) + grid.playbackOffsetSec))
  }
  const downbeat = (beat: number) => Math.max(0, Math.ceil((beat - grid.firstDownbeatPosition) / 4))
  let previous = 0
  const sections = structure.sections.map((s) => {
    const startDownbeatOrdinal = Math.max(previous, downbeat(s.startBeat))
    previous = Math.max(startDownbeatOrdinal + 1, downbeat(s.endBeat))
    const kind = productSectionKind(s.kind)
    return {
      ...s,
      kind,
      label: sectionLabel(kind, s.variant),
      startSec: playback(s.startBeat),
      endSec: playback(s.endBeat),
      startDownbeatOrdinal,
      endDownbeatOrdinal: previous,
      fillStartSec: s.fill && s.transitionBeat > 0 ? playback(s.transitionBeat) : null
    }
  })
  return {
    formatVersion: structureFormatVersion,
    algorithmVersion: structureAlgorithmVersion,
    source: 'algorithmic',
    durationSec: millis(audioDuration + grid.playbackOffsetSec),
    input,
    beatGridSignature: input.beatGridSignature,
    tempoHundredths: grid.tempoHundredths,
    mood: structure.mood,
    endBeat: structure.endBeat,
    sections
  }
}
