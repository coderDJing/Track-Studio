import { expect, it, vi } from 'vitest'
import engine from './globalSongSearch'
import { projectSongSearchRow } from './songSearchProjection'
import { readSongSearchPageResilient } from './songSearchRebuildWorker'

vi.mock('../libraryDb', () => {
  const db = { memory: true }
  return { getLibraryDb: () => db }
})
vi.mock('../libraryTreeDb', () => ({ loadLibraryNodes: () => [] }))
vi.mock('../libraryCacheDb', () => ({ resolveCacheListRootAbs: (root: string) => root }))
vi.mock('../store', () => ({ default: { databaseDir: '' } }))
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
          list_root: 'songs',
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
