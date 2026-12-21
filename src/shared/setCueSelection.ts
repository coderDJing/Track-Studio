import { normalizeSongHotCues } from './hotCues'
import { normalizeSongMemoryCues } from './memoryCues'
import type { ISongInfo } from '../types/globals'

export type SetCueSource = Partial<
  Pick<ISongInfo, 'title' | 'artist' | 'fileName' | 'hotCues' | 'memoryCues'>
>
export type SetCueRow = {
  index: number
  title: string
  artist?: string
  hot: number
  memory: number
  loops: number
}

export function markedSetRows(songs: readonly SetCueSource[]): SetCueRow[] {
  const rows: SetCueRow[] = []
  songs.forEach((song, index) => {
    const hot = normalizeSongHotCues(song.hotCues)
    const memory = normalizeSongMemoryCues(song.memoryCues)
    if (!hot.length && !memory.length) return
    rows.push({
      index,
      title: song.title || song.fileName || '',
      artist: song.artist,
      hot: hot.length,
      memory: memory.length,
      loops: [...hot, ...memory].filter((cue) => cue.isLoop).length
    })
  })
  return rows
}

export function applySetCueChoice<T extends SetCueSource>(
  songs: readonly T[],
  inherit: ReadonlySet<number>
): T[] {
  return songs.map((song, index) => ({
    ...song,
    hotCues: inherit.has(index) ? song.hotCues?.map((cue) => ({ ...cue })) : [],
    memoryCues: inherit.has(index) ? song.memoryCues?.map((cue) => ({ ...cue })) : []
  }))
}

export type SetCuePreview = {
  status: 'choose-cues'
  rows: SetCueRow[]
  total: number
  revision: string
}
export type SetCueAnswer = { revision: string; inherit: number[] }
