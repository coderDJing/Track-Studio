import { expect, it, vi } from 'vitest'
import engine from './globalSongSearch'
import { projectSongSearchRow } from './songSearchProjection'
import { readSongSearchPageResilient } from './songSearchRebuildWorker'

vi.mock('../libraryDb', () => {
  const db = { memory: true }
  return { getLibraryDb: () => db }
})
vi.mock('../libraryTreeDb', () => ({
  loadLibraryNodes: () => [
    { uuid: 'root', parentUuid: null, nodeType: 'root', dirName: 'library' },
    { uuid: 'list1', parentUuid: 'root', nodeType: 'songList', dirName: 'songs' }
  ]
}))
vi.mock('../libraryCacheDb', () => ({ resolveCacheListRootAbs: (root: string) => root }))
vi.mock('../store', () => ({ default: { databaseDir: '/probe' } }))
vi.mock('../utils', () => ({ getCoreFsDirName: (name: string) => name }))
vi.mock('../log', () => ({ log: {} }))
vi.mock('./songListScanWorker', () => ({ verifyPlaylistCacheOffMainThread: vi.fn() }))
vi.mock('./songSearchRebuildWorker', () => ({
  readSongSearchPageResilient: vi.fn(),
  releaseSongSearchRebuildConnection: async () => {}
}))

it('finds tolerant matches through the index, preserves literal ranking and checks every token', async () => {
  const artists = ['AC/DC', 'ACDC', 'Tiësto', 'Beyoncé', 'Other']
  vi.mocked(readSongSearchPageResilient)
    .mockResolvedValueOnce(
      artists.map((artist, i) =>
        projectSongSearchRow({
          row_id: i + 1,
          list_root: '/probe/library/songs',
          file_path: i + '.mp3',
          info_json: JSON.stringify({ artist, title: 'Live', album: 'Set' })
        })
      )
    )
    .mockResolvedValue([])
  const find = async (q: string, limit?: number) =>
    (await engine.query(q, limit)).items.map((item) => item.artist)
  expect(await find('acdc')).toEqual(['ACDC', 'AC/DC'])
  expect(await find('acdc', 1)).toEqual(['ACDC'])
  expect(await find('ac/dc')).toEqual(['AC/DC', 'ACDC'])
  expect(await find('beyonce live')).toEqual(['Beyoncé'])
  expect(await find('tie')).toEqual(['Tiësto'])
  expect(await find('tiesto xyz')).toEqual([])
})

it('only indexes tracks with a playlist and keeps each search term within a field', async () => {
  const row = (id: number, listRoot: string) =>
    projectSongSearchRow({
      row_id: id,
      list_root: listRoot,
      file_path: id + '.mp3',
      info_json: JSON.stringify({
        title: 'Sunset',
        artist: 'Echo',
        composer: 'Blue Sky',
        lyricist: 'Yellow'
      })
    })
  vi.mocked(readSongSearchPageResilient)
    .mockResolvedValueOnce([row(1, '/probe/library/songs/disc1'), row(2, '/probe/library/deleted')])
    .mockResolvedValue([])
  await engine.warmup(true)
  expect((await engine.query('sete')).items).toEqual([])
  expect((await engine.query('skyy')).items).toEqual([])
  const result = await engine.query('sunset bluesky echo')
  expect(result.indexedCount).toBe(1)
  expect(result.items.map((item) => item.songListUUID)).toEqual(['list1'])
})
