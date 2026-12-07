import { describe, expect, it } from 'vitest'
import {
  parseDiscogsRelease,
  parseMusicBrainzRelease,
  selectDiscogsReleaseIds,
  selectMusicBrainzReleaseIds
} from './albumReleaseMatch'

describe('发行检索解析', () => {
  it('MusicBrainz 标题和艺人唯一时返回发行 id，太多则视为不唯一', () => {
    const release = (id: string, title: string) => ({
      id,
      title,
      'artist-credit': [{ name: 'Artist', joinphrase: '' }]
    })
    expect(
      selectMusicBrainzReleaseIds(
        {
          releases: [release('one', 'Album'), release('other', 'Album Deluxe')],
          'release-count': 2
        },
        'Album',
        'Artist'
      )
    ).toEqual({ status: 'ok', ids: ['one'] })
    expect(
      selectMusicBrainzReleaseIds(
        {
          releases: ['a', 'b', 'c', 'd'].map((id) => release(id, 'Album')),
          'release-count': 4
        },
        'Album',
        'Artist'
      ).status
    ).toBe('ambiguous')
  })

  it('解析 MusicBrainz 碟片曲目，并跳过无法对齐的编号', () => {
    expect(
      parseMusicBrainzRelease({
        id: 'rel',
        title: 'Album',
        'artist-credit': [{ name: 'Artist' }],
        'release-group': { 'primary-type': 'Album', 'secondary-types': [] },
        media: [
          {
            position: 1,
            tracks: [
              { number: '1', title: 'One' },
              { number: 'A2', title: 'Side' }
            ]
          }
        ]
      })?.tracks
    ).toEqual([{ discNo: 1, trackNo: 1, title: 'One' }])
  })

  it('Discogs 只接受能对上曲号的曲目，合辑格式会被标出来', () => {
    expect(
      selectDiscogsReleaseIds(
        {
          results: [
            { id: 9, type: 'release', title: 'Artist - Album' },
            { id: 10, type: 'release', title: 'Someone - Other' }
          ],
          pagination: { items: 2 }
        },
        'Album',
        'Artist'
      )
    ).toEqual({ status: 'ok', ids: ['9'] })
    const parsed = parseDiscogsRelease({
      id: 9,
      title: 'Album',
      artists: [{ name: 'Various Artists' }],
      formats: [{ name: 'Compilation', descriptions: [] }],
      tracklist: [
        { position: '1', type_: 'track', title: 'One' },
        { position: 'A2', type_: 'track', title: 'Side' },
        { position: '', type_: 'heading', title: 'Disc' }
      ]
    })
    expect(parsed?.compilation).toBe(true)
    expect(parsed?.tracks).toEqual([{ discNo: 1, trackNo: 1, title: 'One' }])
  })
})
