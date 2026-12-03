import type { ISongInfo } from '../../types/globals'
import { normalizeSongBeatGridMapV2 } from '../../shared/songBeatGridMapV2'

export function normalizeSongCacheInfoForStorage(
  info: ISongInfo,
  absoluteFilePath: string
): ISongInfo {
  const next = { ...info, filePath: absoluteFilePath }
  const beatGridMap = normalizeSongBeatGridMapV2(next.beatGridMap, { allowSingleClip: true })
  if (beatGridMap) {
    delete next.bpm
    delete next.firstBeatMs
    delete next.downbeatBeatOffset
    delete (next as Record<string, unknown>).barBeatOffset
    delete next.beatGridSource
    delete next.beatGridStatus
    next.beatGridMap = beatGridMap
  }
  return next
}
