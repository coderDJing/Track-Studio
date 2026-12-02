import type { ISongInfo } from 'src/types/globals'
import { foldSongSearchText, normalizeSongSearchText, songSearchTerm } from '@shared/songSearchText'
import {
  getSongListFieldDisplayValue,
  getSongListFieldRawValue,
  type SongListFieldDisplayOptions
} from './songListFieldDisplay'

// 只检索列表字段，不遍历封面、波形或分析对象等内部数据；隐藏列也参与匹配。
export const filterSongsByPlaylistSearch = (
  songs: ISongInfo[],
  query: string,
  columnKeys: string[],
  options: SongListFieldDisplayOptions
): ISongInfo[] => {
  const { literal, folded } = songSearchTerm(query)
  if (!literal) return songs
  const keys = [...new Set([...columnKeys, 'filePath'])].filter(
    (key) => key !== 'cover' && key !== 'waveformPreview'
  )
  const exactMatches: ISongInfo[] = []
  const foldedMatches: ISongInfo[] = []
  songs.forEach((song, index) => {
    let hasFoldedMatch = false
    const matches = (value: unknown) => {
      if (typeof value !== 'string' && typeof value !== 'number') return false
      const text = normalizeSongSearchText(value)
      if (text.includes(literal)) return true
      if (folded && !hasFoldedMatch) hasFoldedMatch = foldSongSearchText(text).includes(folded)
      return false
    }
    const exact = keys.some((key) => {
      if (key === 'index') return matches(song.mixOrder || song.playlistTrackNumber || index + 1)
      const raw = getSongListFieldRawValue(song, key)
      if (matches(raw)) return true
      const display = getSongListFieldDisplayValue(song, key, options)
      return display !== raw && matches(display)
    })
    if (exact) exactMatches.push(song)
    else if (hasFoldedMatch) foldedMatches.push(song)
  })
  return exactMatches.concat(foldedMatches)
}
