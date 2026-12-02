import type { ISongInfo } from 'src/types/globals'
import { sameRendererFilePath } from './filePathComparison'

export function adjacentPlayableSong(
  list: readonly ISongInfo[],
  current: ISongInfo | null,
  direction: 1 | -1
): ISongInfo | null {
  if (!current) return null
  const index = list.findIndex((song) => {
    if (current.setItemId) return song.setItemId === current.setItemId
    if (current.mixtapeItemId) return song.mixtapeItemId === current.mixtapeItemId
    return sameRendererFilePath(song.filePath, current.filePath)
  })
  if (index < 0) return null
  for (let i = index + direction; i >= 0 && i < list.length; i += direction) {
    if (list[i].filePath && !list[i].fileMissing) return list[i]
  }
  return null
}
