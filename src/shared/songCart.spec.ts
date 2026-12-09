import { describe, expect, it } from 'vitest'
import type { ISongInfo } from '../types/globals'
import {
  normalizeSongCartState,
  reorderSongCartIds,
  resolveSongCartLocalPath,
  songCartIdentityKey,
  type SongCartItem
} from './songCart'

const makeSong = (overrides: Partial<ISongInfo> = {}): ISongInfo => ({
  filePath: 'D:\\Music\\Track.mp3',
  fileName: 'Track.mp3',
  fileFormat: 'MP3',
  cover: null,
  title: 'Track',
  artist: 'Artist',
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  ...overrides
})

describe('songCart shared helpers', () => {
  it('computes case-insensitive file identity and distinct online identities', () => {
    const upper = songCartIdentityKey(
      { originKind: 'library', song: makeSong({ filePath: 'D:\\Music\\A.mp3' }) },
      true
    )
    const lower = songCartIdentityKey(
      { originKind: 'set', song: makeSong({ filePath: 'd:/music/a.mp3' }) },
      true
    )
    expect(upper).toBe(lower)

    const neteaseDownloaded = songCartIdentityKey(
      {
        originKind: 'neteaseDownloaded',
        song: makeSong({
          filePath: 'netease://preview/123',
          neteaseLocalPath: 'D:/Music/A.mp3'
        })
      },
      true
    )
    expect(neteaseDownloaded).toBe(upper)
    expect(
      resolveSongCartLocalPath({
        originKind: 'neteaseDownloaded',
        song: makeSong({ filePath: 'netease://preview/123', neteaseLocalPath: 'D:/Store/123.flac' })
      })
    ).toBe('D:/Store/123.flac')

    expect(
      songCartIdentityKey(
        {
          originKind: 'qq',
          song: makeSong({
            qqMusicOrigin: { id: 'p1', mid: 'mid-42', title: 'Song' }
          })
        },
        true
      )
    ).toBe('qq:mid-42')

    expect(
      songCartIdentityKey(
        {
          originKind: 'icloud',
          song: makeSong({
            icloudOrigin: { rootToken: 'root1', relativePath: 'dir/a.mp3', key: 'k' }
          })
        },
        true
      )
    ).toBe('icloud:root1:dir/a.mp3')
  })

  it('reorders single and multi-selected cart item ids accurately', () => {
    expect(reorderSongCartIds(['a', 'b', 'c', 'd'], ['c'], 0)).toEqual(['c', 'a', 'b', 'd'])
    expect(reorderSongCartIds(['a', 'b', 'c', 'd'], ['a', 'c'], 4)).toEqual(['b', 'd', 'a', 'c'])
    expect(reorderSongCartIds(['a', 'b', 'c', 'd'], ['b', 'c'], 1)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('drops corrupted items and duplicate ids when normalizing persisted state', () => {
    const valid: SongCartItem = {
      id: 'id-1',
      addedAtMs: 100,
      originKind: 'library',
      sourceListUuid: 'list-1',
      sourceLibraryName: 'FilterLibrary',
      originLabel: 'Filter / Demo',
      song: makeSong()
    }
    const normalized = normalizeSongCartState({
      version: 1,
      autoRemoveOnDragOut: true,
      items: [
        valid,
        { ...valid },
        { id: 'bad-origin', originKind: 'unknown', song: makeSong() },
        { id: 'no-path', originKind: 'library', song: { title: 'x' } }
      ]
    })
    expect(normalized.autoRemoveOnDragOut).toBe(true)
    expect(normalized.items).toHaveLength(1)
    expect(normalized.items[0].id).toBe('id-1')
  })
})
