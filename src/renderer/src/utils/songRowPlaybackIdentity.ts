import type { ISongInfo } from 'src/types/globals'
import { resolveNeteaseSongIdFromPathAliases } from '@shared/netease'
import { rendererFilePathKey } from './filePathComparison'

// A loaded song must resolve to the displayed list's row key, which can be a
// file path, SET occurrence ID, cloud song ID, or external-library track ID.
export const createSongRowPlaybackLookup = (
  songs: readonly ISongInfo[],
  getRowKey: (song: ISongInfo) => string,
  pathKey: (filePath: string) => string = rendererFilePathKey
) => {
  const rowsByPath = new Map<string, ISongInfo[]>()
  const rowsBySetItemId = new Map<string, ISongInfo>()
  const rowsByMixtapeItemId = new Map<string, ISongInfo>()
  const rowsByNeteaseId = new Map<string, ISongInfo[]>()
  const rowsByQqMid = new Map<string, ISongInfo[]>()

  const pushToMap = (map: Map<string, ISongInfo[]>, key: string, song: ISongInfo) => {
    if (!key) return
    const list = map.get(key)
    if (list) list.push(song)
    else map.set(key, [song])
  }

  for (const song of songs) {
    pushToMap(rowsByPath, pathKey(song.filePath), song)
    if (song.setItemId) rowsBySetItemId.set(song.setItemId, song)
    if (song.mixtapeItemId) rowsByMixtapeItemId.set(song.mixtapeItemId, song)
    const neteaseId = resolveNeteaseSongIdFromPathAliases(song)
    if (neteaseId) pushToMap(rowsByNeteaseId, neteaseId, song)
    const qqMid = String(song.qqMusicOrigin?.mid || '').trim()
    if (qqMid) pushToMap(rowsByQqMid, qqMid, song)
  }

  return (song: ISongInfo | null | undefined): string[] => {
    if (!song?.filePath) return []
    const loadedKey = getRowKey(song)
    if (song.setItemId && loadedKey === song.setItemId) {
      const exactSetRow = rowsBySetItemId.get(song.setItemId)
      if (exactSetRow) return [getRowKey(exactSetRow)]
    }
    if (song.mixtapeItemId && loadedKey === song.mixtapeItemId) {
      const exactMixtapeRow = rowsByMixtapeItemId.get(song.mixtapeItemId)
      if (exactMixtapeRow) return [getRowKey(exactMixtapeRow)]
    }
    const directMatches = rowsByPath.get(pathKey(song.filePath)) || []
    const qqMid = String(song.qqMusicOrigin?.mid || '').trim()
    const neteaseId = resolveNeteaseSongIdFromPathAliases(song)
    const candidates =
      directMatches.length > 0
        ? directMatches
        : (qqMid && rowsByQqMid.get(qqMid)) || (neteaseId && rowsByNeteaseId.get(neteaseId)) || []
    const usesItemId =
      (song.setItemId && loadedKey === song.setItemId) ||
      (song.mixtapeItemId && loadedKey === song.mixtapeItemId)
    return candidates.filter((item) => !usesItemId || getRowKey(item) === loadedKey).map(getRowKey)
  }
}
