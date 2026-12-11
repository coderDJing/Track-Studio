import type { ISongInfo } from '../types/globals'
import { normalizeSongStructureAnalysis, type SongStructureAnalysis } from './songStructure'
import { isStructureAttempt } from './songStructureEngine/resultValidation'
import type { StructureAttempt } from './songStructureEngine/projection'
export interface SongStructureUpdate {
  filePath?: string
  songStructure?: SongStructureAnalysis | null
  structureAttempt?: StructureAttempt
}

export function applySongStructureUpdate(song: ISongInfo, payload: SongStructureUpdate): ISongInfo {
  const structure = normalizeSongStructureAnalysis(payload.songStructure)
  const omission =
    isStructureAttempt(payload.structureAttempt) && payload.structureAttempt.status === 'omitted'
      ? payload.structureAttempt
      : undefined
  if (!structure && !omission) return song
  const input = structure && 'input' in structure ? structure.input : omission?.input
  if (
    input &&
    song.beatGridMap &&
    (song.beatGridMap.signature !== input.beatGridSignature ||
      (typeof song.timeBasisOffsetMs === 'number' &&
        song.timeBasisOffsetMs !== input.timeBasisOffsetMs))
  )
    return song
  if (
    JSON.stringify(song.songStructure) === JSON.stringify(structure) &&
    JSON.stringify(song.structureAttempt) === JSON.stringify(omission)
  )
    return song
  return { ...song, songStructure: structure, structureAttempt: omission }
}
