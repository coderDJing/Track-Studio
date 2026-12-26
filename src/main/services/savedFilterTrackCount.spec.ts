// Run: pnpm exec vitest run src/main/services/savedFilterTrackCount.spec.ts
import { describe, expect, it, vi } from 'vitest'
import type { ISongInfo, ISongsAreaColumn } from '../../types/globals'
import { mainFilePathKey } from '../filePathComparison'
import { readQualitySummaries } from './audioQualityDetection/cache'

vi.mock('../store', () => ({ default: { databaseDir: '', settingConfig: { audioExt: [] } } }))
vi.mock('../utils', () => ({ resolveLibraryPath: (p: string) => ({ absPath: p }) }))
vi.mock('../curatedArtistLibrary', () => ({
  getCuratedArtistLibrarySnapshot: () => ({ artists: [] })
}))
vi.mock('../mixtapeDb', () => ({ listMixtapeItems: () => [] }))
const mock = vi.hoisted(() => ({ loadSet: vi.fn(), open: vi.fn(), fastLoad: vi.fn() }))
vi.mock('../ipc/setListHandlers', () => ({ loadSetPlaylistSongs: mock.loadSet }))
vi.mock('./audioQualityDetection/cache', () => ({ readQualitySummaries: vi.fn() }))
vi.mock('./globalSongSearch', () => ({ default: { getPlaylistFastLoad: mock.fastLoad } }))
vi.mock('./playlistViewSnapshotService', () => ({
  openPlaylistViewFast: mock.open
}))
vi.mock('./playerTags', () => ({ readPlayerTagFields: async () => ({}) }))
vi.mock('./songListScanWorker', () => ({
  scanSongListOffMainThread: async () => ({ scanData: [] })
}))

import {
  batchCountSavedFilters,
  computeSavedFilterCountsFromSourceMap
} from './savedFilterTrackCount'

const song = (overrides: Partial<ISongInfo> & { filePath: string }): ISongInfo => ({
  fileName: overrides.filePath.split('/').pop() || 'track.mp3',
  fileFormat: 'MP3',
  cover: null,
  title: 'Track',
  artist: 'Artist',
  album: 'Album',
  duration: '04:00',
  genre: '',
  label: '',
  bitrate: 320,
  container: 'mp3',
  ...overrides
})

const col = (overrides: Partial<ISongsAreaColumn> & { key: string }): ISongsAreaColumn => ({
  columnName: overrides.key,
  show: true,
  width: 100,
  filterActive: true,
  ...overrides
})

it('requires a current snapshot only for sources used by cue rules in any group', async () => {
  const pending = song({ filePath: '/lib/a.mp3' })
  const other = song({ filePath: '/lib/other.mp3' })
  mock.open.mockImplementation(({ songListUUID, requireVerified }) => {
    if (songListUUID === 'other') return { hit: true, items: [other] }
    return { hit: !requireVerified, items: [pending] }
  })
  mock.fastLoad.mockResolvedValueOnce({
    hit: true,
    items: [
      { ...pending, memoryCues: [{ sec: 0, isLoop: true, loopEndSec: 8 }] },
      song({ filePath: '/lib/b.mp3', hotCues: [{ slot: 1, sec: 0 }] }),
      song({ filePath: '/lib/c.mp3' })
    ]
  })
  const noCues = col({ key: 'noCues', filterType: 'noCues', show: false })
  const result = await batchCountSavedFilters({
    sourceLibrary: 'CuratedLibrary',
    sources: ['shared', 'other'].map((uuid) => ({ uuid, path: '/lib/' + uuid })),
    items: [
      { id: 'all', sourceUuids: ['shared', 'other'], groupColumns: [] },
      {
        id: 'pending',
        sourceUuids: ['shared'],
        groupColumns: [
          [col({ key: 'title', filterType: 'text', filterValue: 'Missing' })],
          [noCues]
        ]
      },
      {
        id: 'marked',
        sourceUuids: ['shared'],
        groupColumns: [[{ ...noCues, filterNegated: true }]]
      }
    ]
  })
  expect(mock.open).toHaveBeenCalledWith(
    expect.objectContaining({ songListUUID: 'shared', requireVerified: true })
  )
  expect(mock.open).toHaveBeenCalledWith(
    expect.objectContaining({ songListUUID: 'other', requireVerified: false })
  )
  expect(mock.fastLoad.mock.calls).toEqual([['shared']])
  expect(result.counts).toEqual({ all: 4, pending: 1, marked: 2 })
})

describe('computeSavedFilterCountsFromSourceMap', () => {
  it.each(['FilterLibrary', 'CuratedLibrary', 'SetLibrary'] as const)(
    'reads measurements once per active path without collapsing repeated %s entries',
    async (sourceLibrary) => {
      const a = song({ filePath: '/tracks/a.mp3', setItemId: '1' })
      const b = song({ filePath: '/tracks/b.mp3', setItemId: '2' })
      const rows = [a, b, { ...a, setItemId: '3' }]
      const unrelated = [song({ filePath: '/tracks/elsewhere.mp3', setItemId: '4' })]
      mock.loadSet.mockImplementation(async (uuid) => ({
        scanData: uuid === 'selected' ? rows : unrelated
      }))
      mock.open.mockImplementation(({ songListUUID }) => ({
        hit: true,
        items: songListUUID === 'selected' ? rows : unrelated
      }))
      const read = vi
        .mocked(readQualitySummaries)
        .mockReset()
        .mockResolvedValue(
          new Map([
            [
              mainFilePathKey(a.filePath),
              {
                overall: 'suspicious',
                checks: [
                  { kind: 'fakeLossless', verdict: 'fail', messageCode: 'losslessLikelyTranscode' }
                ],
                cutoffHz: 16000
              }
            ]
          ])
        )
      const sources = [
        { uuid: 'selected', path: 'one' },
        { uuid: 'other', path: 'two' }
      ]
      const makeItem = (filterValue: string, source = 'selected', active = true) => ({
        id: filterValue,
        sourceUuids: [source],
        groupColumns: [
          [col({ key: 'audioQuality', filterType: 'quality', filterActive: active, filterValue })]
        ]
      })
      const disabled = makeItem('looksOk', 'other', false)
      await batchCountSavedFilters({ sourceLibrary, sources, items: [disabled] })
      expect(read).not.toHaveBeenCalled()
      const { counts } = await batchCountSavedFilters({
        sourceLibrary,
        sources,
        items: [disabled, makeItem('suspicious'), makeItem('unchecked'), makeItem('fakeLossless')]
      })
      expect(read).toHaveBeenCalledTimes(1)
      expect(read.mock.calls[0][0]).toEqual([a.filePath, b.filePath])
      const matches = sourceLibrary === 'SetLibrary' ? 2 : 1
      expect(counts).toMatchObject({ suspicious: matches, unchecked: 1, fakeLossless: matches })
    }
  )
  it('deduplicates local library tracks by filePath across sources and evaluates OR groups', () => {
    const a = song({ filePath: '/lib/a.mp3', bpm: 124, key: '8A', rating: 5 })
    const b = song({ filePath: '/lib/b.mp3', bpm: 132, key: '9A', rating: 3 })
    const c = song({ filePath: '/lib/c.mp3', bpm: 126, key: '4A', rating: 4 })

    const songsBySource = new Map<string, ISongInfo[]>([
      ['pl-1', [a, b]],
      ['pl-2', [a, c]] // a 重复出现在两个源歌单中
    ])

    const counts = computeSavedFilterCountsFromSourceMap(
      [
        {
          id: 'sf-bpm',
          sourceUuids: ['pl-1', 'pl-2'],
          groupColumns: [
            [col({ key: 'bpm', filterType: 'bpm', filterOp: 'lte', filterNumber: '128' })]
          ]
        },
        {
          id: 'sf-or',
          sourceUuids: ['pl-1', 'pl-2'],
          groupColumns: [
            [col({ key: 'rating', filterType: 'rating', filterOp: 'gte', filterNumber: '5' })],
            [col({ key: 'bpm', filterType: 'bpm', filterOp: 'gte', filterNumber: '130' })]
          ]
        }
      ],
      songsBySource,
      { isSetOrMixtape: false }
    )

    // a 与 c 满足 BPM <= 128（a 去重后只算 1 次）
    expect(counts['sf-bpm']).toBe(2)
    // a 满足 rating >= 5，b 满足 bpm >= 130
    expect(counts['sf-or']).toBe(2)
  })

  it('keeps distinct SET entries sharing the same filePath and supports tag & curated filters', () => {
    const s1 = song({ filePath: '/lib/a.mp3', setItemId: 'item-1', artist: 'Curated DJ' })
    const s2 = song({ filePath: '/lib/a.mp3', setItemId: 'item-2', artist: 'Curated DJ' })
    const s3 = song({ filePath: '/lib/b.mp3', setItemId: 'item-3', artist: 'Other' })

    const songsBySource = new Map<string, ISongInfo[]>([['set-1', [s1, s2, s3]]])
    const tagMembership = new Map<string, string[]>([
      ['/lib/a.mp3', ['tag-peak']],
      ['/lib/b.mp3', ['tag-warm']]
    ])

    const counts = computeSavedFilterCountsFromSourceMap(
      [
        {
          id: 'sf-tags',
          sourceUuids: ['set-1'],
          groupColumns: [
            [
              col({
                key: 'myTags',
                filterType: 'tags',
                filterValue: JSON.stringify([{ id: 'tag-peak', name: 'Peak' }])
              })
            ]
          ]
        },
        {
          id: 'sf-curated',
          sourceUuids: ['set-1'],
          groupColumns: [
            [
              col({
                key: 'artist',
                filterType: 'text',
                filterCuratedOnly: true
              })
            ]
          ]
        }
      ],
      songsBySource,
      {
        isSetOrMixtape: true,
        tagMembership,
        curatedArtists: [{ name: 'Curated DJ' }]
      }
    )

    expect(counts['sf-tags']).toBe(2)
    expect(counts['sf-curated']).toBe(2)
  })
})
