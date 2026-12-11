import {
  hasCompletedStructureAnalysis,
  hasUsableSongStructureAnalysis,
  normalizeSongStructureAnalysis
} from '../../shared/songStructure'
import { isStructureAttempt } from '../../shared/songStructureEngine/resultValidation'
import type { ISongInfo } from '../../types/globals'

type SongStructureCarrier = Pick<
  ISongInfo,
  'beatGridMap' | 'songStructure' | 'structureAttempt' | 'timeBasisOffsetMs'
>

export const discardIncompatibleSongStructure = (info: SongStructureCarrier) => {
  if (!normalizeSongStructureAnalysis(info.songStructure)) return
  if (!hasUsableSongStructureAnalysis(info)) delete info.songStructure
}

export const preserveBestAvailableSongStructure = (
  target: SongStructureCarrier,
  cachedInfo?: SongStructureCarrier | null
) => {
  if (!cachedInfo || hasCompletedStructureAnalysis(target)) return
  const attempt = cachedInfo.structureAttempt
  if (
    isStructureAttempt(attempt) &&
    target.beatGridMap?.signature === attempt.input.beatGridSignature &&
    (target.timeBasisOffsetMs === undefined ||
      target.timeBasisOffsetMs === attempt.input.timeBasisOffsetMs)
  ) {
    target.structureAttempt = attempt
    if (attempt.status === 'omitted') {
      delete target.songStructure
      return
    }
  }
  if (
    hasUsableSongStructureAnalysis(target) &&
    !hasCompletedStructureAnalysis({ ...target, songStructure: cachedInfo.songStructure })
  )
    return
  const structure = normalizeSongStructureAnalysis(cachedInfo.songStructure)
  if (!structure) return
  if (!hasUsableSongStructureAnalysis({ ...target, songStructure: structure })) return
  target.songStructure = structure
}
