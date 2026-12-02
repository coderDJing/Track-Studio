import { describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { splitPlaylistSearchText } from './playlistSearchText'
import { filterSongsByPlaylistSearch } from './playlistSongSearch'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

const song = (artist: string, i: number): ISongInfo => ({
  artist,
  title: '',
  album: '',
  cover: null,
  filePath: String(i),
  fileName: String(i),
  fileFormat: '',
  duration: '',
  genre: '',
  label: '',
  bitrate: undefined,
  container: ''
})
const search = (artists: string[], query: string) =>
  filterSongsByPlaylistSearch(artists.map(song), query, ['artist'], {
    keyDisplayStyle: 'Classic',
    isDesktopRekordboxSong: false
  }).map((s) => s.artist)

describe('song name search', () => {
  it('keeps literal matches first, then tolerant matches in playlist order', () => {
    expect(search(['Tiësto', 'other', 'ＴＩＥＳＴＯ', 'Tie\u0308sto'], 'Tiesto')).toEqual([
      'ＴＩＥＳＴＯ',
      'Tiësto',
      'Tie\u0308sto'
    ])
    expect(search(['AC/DC', 'ACDC'], 'acdc')).toEqual(['ACDC', 'AC/DC'])
  })
  it('keeps symbols, non-Latin marks and literal-only searches distinct', () => {
    expect(search(['パ', 'ハ'], 'ハ')).toEqual(['ハ'])
    expect(search(['AC/DC', 'ACDC'], '/')).toEqual(['AC/DC'])
    expect(search(['12.5', '125'], '125')).toEqual(['125'])
    expect(search(['F', 'F#'], 'F#')).toEqual(['F#'])
    expect(search(['中文', '歌曲'], '中文')).toEqual(['中文'])
  })
  it('maps multi-token matches to their original graphemes', () => {
    expect(splitPlaylistSearchText('Mix: ＡＣ／ＤＣ × Tie\u0308sto', ['acdc', 'tiesto'])).toEqual([
      { text: 'Mix: ', matched: false },
      { text: 'ＡＣ／ＤＣ', matched: true },
      { text: ' × ', matched: false },
      { text: 'Tie\u0308sto', matched: true }
    ])
    expect(
      splitPlaylistSearchText('AC/DC + acdc', 'acdc')
        .filter((p) => p.matched)
        .map((p) => p.text)
    ).toEqual(['AC/DC', 'acdc'])
    expect(splitPlaylistSearchText('ＡＣ／ＤＣ', '/')).toContainEqual({ text: '／', matched: true })
  })
})
