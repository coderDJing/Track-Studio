import type { ISongInfo } from '../../../../../../types/globals'

// 只移动已有成员。写入期间成员变了就不能套用旧顺序，须重新核对。
export function projectTrackOrder(
  songs: ISongInfo[],
  numbers: ReadonlyMap<string, number>,
  getId: (song: ISongInfo) => string
): ISongInfo[] | null {
  if (songs.length !== numbers.size) return null
  const next = new Array<ISongInfo>(songs.length)
  for (const song of songs) {
    const number = numbers.get(getId(song))
    if (number === undefined || next[number - 1]) return null
    next[number - 1] =
      song.playlistTrackNumber === number ? song : { ...song, playlistTrackNumber: number }
  }
  return next.every((song, index) => song === songs[index]) ? songs : next
}
