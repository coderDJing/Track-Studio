import type { ISongInfo } from '../../types/globals'
import { normalizeSongBeatGridMapV2 } from '../../shared/songBeatGridMapV2'

export function stripSetPlaylistOnlySongFields<T extends Partial<ISongInfo>>(info: T): T {
  if (!('setItemId' in info) && !('orderBlockId' in info)) return info
  const next = { ...info }
  delete next.setItemId
  delete next.orderBlockId
  return next
}

export function normalizeSongCacheInfoForStorage(
  info: ISongInfo,
  absoluteFilePath: string
): ISongInfo {
  const next = stripSetPlaylistOnlySongFields({ ...info, filePath: absoluteFilePath })
  const beatGridMap = normalizeSongBeatGridMapV2(next.beatGridMap, { allowSingleClip: true })
  if (beatGridMap) {
    delete next.bpm
    delete next.firstBeatMs
    delete next.downbeatBeatOffset
    delete (next as Record<string, unknown>).barBeatOffset
    delete next.beatGridSource
    delete next.beatGridStatus
    if (beatGridMap.source !== 'rekordbox') {
      delete next.rekordboxGridEntries
    }
    next.beatGridMap = beatGridMap
  }
  return next
}
