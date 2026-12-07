import { describe, expect, it } from 'vitest'
import type { LibraryTrack } from './libraryTracks'
import { ignoreKey } from './store'
import { buildIncompleteAlbumCheck } from './albumCompleteness'
import {
  decideOnlineMatch,
  type OfficialRelease,
  type ReleaseLookupResult
} from './albumReleaseMatch'

const track = (
  filePath: string,
  fields: Partial<LibraryTrack> & { trackNo?: number | null } = {}
): LibraryTrack => ({
  listRoot: 'list',
  filePath,
  absFilePath: filePath,
  fileName: filePath,
  title: fields.title ?? filePath,
  artist: fields.artist ?? 'Artist',
  album: fields.album ?? 'Album',
  albumArtist: fields.albumArtist ?? 'Artist',
  trackNo: fields.trackNo === undefined ? null : fields.trackNo,
  trackTotal: fields.trackTotal === undefined ? null : fields.trackTotal,
  discNo: fields.discNo === undefined ? null : fields.discNo,
  albumIdentityPending: fields.albumIdentityPending,
  genre: fields.genre,
  duration: '',
  bitrate: null,
  size: 1,
  mtimeMs: 1,
  songListName: 'Playlist',
  songListPath: 'Playlist',
  songListUuid: 'playlist'
})

const numbered = (album: string, items: Array<[number, string, number?]>) =>
  items.map(([trackNo, title, trackTotal]) =>
    track(`${trackNo}.flac`, {
      album,
      title,
      trackNo,
      trackTotal: trackTotal ?? null,
      albumArtist: 'Artist'
    })
  )

describe('专辑缺轨本地判断', () => {
  it('报告曲号中间的空缺', () => {
    const result = buildIncompleteAlbumCheck(
      numbered('Album', [
        [1, 'One'],
        [2, 'Two'],
        [4, 'Four'],
        [5, 'Five']
      ]),
      new Set()
    )
    expect(result.hitCount).toBe(1)
    expect(result.incompleteAlbums?.[0]?.missing.map((item) => item.trackNo)).toEqual([3])
    expect(result.incompleteAlbums?.[0]?.missing[0]?.title).toBeUndefined()
  })

  it('曲目总数大于在库数量时补上结尾缺号', () => {
    const result = buildIncompleteAlbumCheck(
      numbered('Album', [
        [1, 'One', 5],
        [2, 'Two', 5],
        [3, 'Three', 5]
      ]),
      new Set()
    )
    expect(result.incompleteAlbums?.[0]?.missing.map((item) => item.trackNo)).toEqual([4, 5])
    expect(result.incompleteAlbums?.[0]?.trackTotal).toBe(5)
  })

  it('单曲、只有一首且没有曲目总数、或总数为 1 时不报', () => {
    expect(
      buildIncompleteAlbumCheck([track('a.flac', { trackNo: null })], new Set()).hitCount
    ).toBe(0)
    expect(
      buildIncompleteAlbumCheck([track('a.flac', { trackNo: 1, trackTotal: 1 })], new Set())
        .hitCount
    ).toBe(0)
    expect(
      buildIncompleteAlbumCheck(
        [
          track('a.flac', { trackNo: 1, trackTotal: 1 }),
          track('b.flac', { trackNo: 1, trackTotal: 1, title: 'B' })
        ],
        new Set()
      ).hitCount
    ).toBe(0)
  })

  it('没有曲目总数时不把开头缺号当成缺轨', () => {
    const result = buildIncompleteAlbumCheck(
      numbered('Album', [
        [2, 'Two'],
        [3, 'Three'],
        [4, 'Four']
      ]),
      new Set()
    )
    expect(result.hitCount).toBe(0)
  })

  it('曲号重复或夹着没曲号的文件时不猜缺了哪一首', () => {
    expect(
      buildIncompleteAlbumCheck(
        [
          track('a.flac', { trackNo: 1, title: 'One' }),
          track('b.flac', { trackNo: 1, title: 'Also' }),
          track('c.flac', { trackNo: 3, title: 'Three' })
        ],
        new Set()
      ).hitCount
    ).toBe(0)
    expect(
      buildIncompleteAlbumCheck(
        [
          track('a.flac', { trackNo: 1, title: 'One' }),
          track('b.flac', { trackNo: null, title: 'Maybe' }),
          track('c.flac', { trackNo: 3, title: 'Three' })
        ],
        new Set()
      ).hitCount
    ).toBe(0)
  })

  it('只有数量对不上时报告缺口，不编曲号', () => {
    const result = buildIncompleteAlbumCheck(
      [
        track('a.flac', { trackNo: null, trackTotal: 4, title: 'One' }),
        track('b.flac', { trackNo: null, trackTotal: 4, title: 'Two' })
      ],
      new Set()
    )
    expect(result.incompleteAlbums?.[0]?.missing).toEqual([])
    expect(result.incompleteAlbums?.[0]?.shortfall).toBe(2)
  })

  it('按专辑艺人和碟号分开，不把不同专辑捏在一起', () => {
    const result = buildIncompleteAlbumCheck(
      [
        ...numbered('Album', [
          [1, 'One'],
          [3, 'Three']
        ]).map((item) => ({ ...item, discNo: 1 })),
        track('other.flac', { album: 'Album', albumArtist: 'Other', trackNo: 1, title: 'Solo' }),
        track('d2a.flac', { discNo: 2, trackNo: 1, title: 'Side A' }),
        track('d2b.flac', { discNo: 2, trackNo: 2, title: 'Side B' })
      ],
      new Set()
    )
    expect(result.hitCount).toBe(1)
    expect(result.incompleteAlbums?.[0]?.discNo).toBe(1)
    expect(result.incompleteAlbums?.[0]?.missing.map((item) => item.trackNo)).toEqual([2])
  })

  it('群星和混音集在没有唯一发行时不报', () => {
    const various = buildIncompleteAlbumCheck(
      [1, 2, 4].map((trackNo) =>
        track(`${trackNo}.flac`, {
          albumArtist: 'Various Artists',
          artist: `Guest ${trackNo}`,
          trackNo,
          title: `Track ${trackNo}`
        })
      ),
      new Set()
    )
    expect(various.hitCount).toBe(0)
    const mixed = buildIncompleteAlbumCheck(
      numbered('Club DJ Mix', [
        [1, 'One'],
        [2, 'Two'],
        [4, 'Four']
      ]),
      new Set()
    )
    expect(mixed.hitCount).toBe(0)
  })

  it('忽略后不再出现在问题里，取消忽略前仍可恢复', () => {
    const tracks = numbered('Album', [
      [1, 'One'],
      [2, 'Two'],
      [4, 'Four']
    ])
    const ignored = new Set(
      tracks.map((item) => ignoreKey(item.listRoot, item.filePath, 'incompleteAlbums'))
    )
    const hidden = buildIncompleteAlbumCheck(tracks, ignored)
    expect(hidden.hitCount).toBe(0)
    expect(hidden.ignoredCount).toBe(3)

    ignored.delete(ignoreKey(tracks[0].listRoot, tracks[0].filePath, 'incompleteAlbums'))
    const restored = buildIncompleteAlbumCheck(tracks, ignored)
    expect(restored.hitCount).toBe(1)
    expect(restored.incompleteAlbums?.[0]?.missing.map((item) => item.trackNo)).toEqual([3])
    expect(restored.incompleteAlbums?.[0]?.tracks).toHaveLength(1)
    expect(restored.ignoredCount).toBe(2)
  })

  it('忽略一首已在库的曲目不会制造新的缺号', () => {
    const tracks = numbered('Album', [
      [1, 'One'],
      [2, 'Two'],
      [3, 'Three']
    ])
    const ignored = new Set([ignoreKey(tracks[1].listRoot, tracks[1].filePath, 'incompleteAlbums')])
    expect(buildIncompleteAlbumCheck(tracks, ignored).hitCount).toBe(0)
  })

  it('不修改曲目上的专辑、标题或曲号', () => {
    const tracks = numbered('Album', [
      [1, 'One'],
      [3, 'Three']
    ])
    const before = tracks.map((item) => ({
      album: item.album,
      title: item.title,
      trackNo: item.trackNo,
      albumArtist: item.albumArtist
    }))
    buildIncompleteAlbumCheck(
      tracks,
      new Set(),
      new Map([[tracks[0].album, { kind: 'named', titles: { 2: 'Two' } }]])
    )
    expect(
      tracks.map((item) => ({
        album: item.album,
        title: item.title,
        trackNo: item.trackNo,
        albumArtist: item.albumArtist
      }))
    ).toEqual(before)
  })

  it('曲号还没读完时先不判断这张专辑', () => {
    const tracks = numbered('Album', [
      [1, 'One'],
      [3, 'Three']
    ])
    tracks.push(track('pending.flac', { albumIdentityPending: true, trackNo: null }))
    expect(buildIncompleteAlbumCheck(tracks, new Set()).hitCount).toBe(0)
    expect(buildIncompleteAlbumCheck(tracks, new Set()).status).toBe('working')
  })
})

const release = (
  id: string,
  third: string,
  fields: Partial<OfficialRelease> = {}
): OfficialRelease => ({
  id,
  source: 'musicbrainz',
  title: 'Album',
  artist: 'Artist',
  primaryType: 'Album',
  compilation: false,
  tracks: [
    { discNo: 1, trackNo: 1, title: 'One' },
    { discNo: 1, trackNo: 2, title: 'Two' },
    { discNo: 1, trackNo: 3, title: third }
  ],
  ...fields
})

const input = {
  album: 'Album',
  albumArtist: 'Artist',
  discNo: null,
  trackTotal: null,
  withheld: false,
  owned: [
    { trackNo: 1, title: 'One' },
    { trackNo: 2, title: 'Two' }
  ],
  missingTrackNos: [3]
}

const ok = (releases: OfficialRelease[]): ReleaseLookupResult => ({ status: 'ok', releases })

describe('专辑缺轨在线匹配', () => {
  it('唯一发行时补上缺失曲名', () => {
    expect(
      decideOnlineMatch(input, [ok([release('mb', 'Three')]), { status: 'failed', releases: [] }])
    ).toEqual({ kind: 'named', titles: { 3: 'Three' } })
  })

  it('多个发行对不齐时只保留本地缺号', () => {
    expect(
      decideOnlineMatch(input, [ok([release('a', 'Three A'), release('b', 'Three B')])])
    ).toEqual({ kind: 'local' })
    expect(decideOnlineMatch(input, [{ status: 'ambiguous', releases: [] }])).toEqual({
      kind: 'local'
    })
    expect(
      decideOnlineMatch(input, [
        { status: 'failed', releases: [] },
        { status: 'failed', releases: [] }
      ])
    ).toEqual({ kind: 'local' })
  })

  it('群星没有唯一发行时不展示，对上合辑后才写出曲名', () => {
    const various = { ...input, albumArtist: 'Various Artists', withheld: true }
    expect(
      decideOnlineMatch(various, [ok([release('a', 'Three A'), release('b', 'Three B')])])
    ).toEqual({
      kind: 'drop'
    })
    expect(
      decideOnlineMatch(various, [
        ok([release('mb', 'Three', { artist: 'Various Artists', compilation: true })])
      ])
    ).toEqual({ kind: 'named', titles: { 3: 'Three' } })
  })

  it('唯一结果是单曲时不报', () => {
    expect(
      decideOnlineMatch(input, [ok([release('single', 'Three', { primaryType: 'Single' })])])
    ).toEqual({ kind: 'suppress' })
  })

  it('命名结果写进体检组，但不新增本地没有的缺号', () => {
    const tracks = numbered('Album', [
      [1, 'One'],
      [2, 'Two'],
      [4, 'Four']
    ])
    const result = buildIncompleteAlbumCheck(
      tracks,
      new Set(),
      new Map([
        ['album\u0000artist\u0000none', { kind: 'named', titles: { 3: 'Three', 9: 'Extra' } }]
      ])
    )
    expect(result.incompleteAlbums?.[0]?.missing).toEqual([{ trackNo: 3, title: 'Three' }])
  })
})
