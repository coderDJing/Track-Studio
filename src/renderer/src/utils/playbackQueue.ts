import { removedQqPlayingPosition } from './qqMusicQueue'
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
    if (current.qqMusicOrigin) return song.qqMusicOrigin?.mid === current.qqMusicOrigin.mid
    return sameRendererFilePath(song.filePath, current.filePath)
  })
  let start = index + direction
  if (index < 0) {
    const gap = removedQqPlayingPosition(list, current)
    if (gap === undefined) return null
    start = direction === 1 ? gap : gap - 1
  }
  for (let i = start; i >= 0 && i < list.length; i += direction) {
    if (list[i].filePath && !list[i].fileMissing) return list[i]
  }
  return null
}
