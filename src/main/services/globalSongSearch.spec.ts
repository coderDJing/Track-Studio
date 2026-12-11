import { beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import engine from './globalSongSearch'
import { projectSongSearchRow } from './songSearchProjection'
import { readSongSearchPageResilient } from './songSearchRebuildWorker'

const mocks = vi.hoisted(() => ({
  state: { databaseDir: '/probe', settingConfig: { audioExt: ['.mp3'] } },
  db: { memory: true },
  nodes: [
    { uuid: 'root', parentUuid: null as string | null, nodeType: 'root', dirName: 'library' },
    { uuid: 'list1', parentUuid: 'root', nodeType: 'songList', dirName: 'songs' }
  ],
  verify: vi.fn()
}))

vi.mock('../libraryDb', () => ({ getLibraryDb: () => mocks.db }))
vi.mock('../libraryTreeDb', () => ({ loadLibraryNodes: () => mocks.nodes }))
vi.mock('../libraryCacheDb', () => ({
  resolveCacheListRootAbs: (root: string) => root,
  resolveCacheFilePath: (root: string, file: string) => path.resolve(root, file)
}))
vi.mock('../store', () => ({ default: mocks.state }))
vi.mock('../utils', () => ({ getCoreFsDirName: (name: string) => name }))
vi.mock('../log', () => ({ log: {} }))
vi.mock('./songListScanWorker', () => ({ verifyPlaylistCacheOffMainThread: mocks.verify }))
vi.mock('./songSearchRebuildWorker', () => ({
  readSongSearchPageResilient: vi.fn(),
  releaseSongSearchRebuildConnection: async () => {}
}))

beforeEach(() => {
  mocks.state.databaseDir = '/probe'
  mocks.db = { memory: true }
  mocks.verify.mockReset()
  vi.mocked(readSongSearchPageResilient).mockReset().mockResolvedValue([])
})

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

const cacheRow = (rowId: number, title: string, filePath = `${rowId}.mp3`, parsedFilePath = '') =>
  projectSongSearchRow({
    row_id: rowId,
    list_root: path.join(mocks.state.databaseDir, 'library/songs'),
    file_path: filePath,
    info_json: JSON.stringify({ title, filePath: parsedFilePath })
  })

it('uses the current library and resumes rebuilding after a mutation during an in-flight read', async () => {
  vi.mocked(readSongSearchPageResilient).mockResolvedValueOnce([cacheRow(1, 'old-only')])
  expect((await engine.query('old-only')).items).toHaveLength(1)
  const original = mocks.db
  mocks.db = { memory: true }
  mocks.state.databaseDir = '/new-library'
  vi.mocked(readSongSearchPageResilient)
    .mockImplementationOnce(async (db) => {
      expect(db).not.toBe(original)
      engine.markDirty('rename-during-rebuild', { songListUUID: 'list1' })
      return [cacheRow(1, 'intermediate')]
    })
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([cacheRow(1, 'new-only')])

  expect((await engine.query('old-only')).items).toEqual([])
  expect(engine.getStats().dirty).toBe(true)
  expect((await engine.query('new-only')).items.map((item) => item.filePath)).toEqual([
    path.resolve('/new-library/library/songs', '1.mp3')
  ])
  expect(engine.getStats().dirty).toBe(false)
})

it('uses the current cache key, suppresses duplicate rows and exposes the uncapped match count', async () => {
  vi.mocked(readSongSearchPageResilient).mockResolvedValueOnce([
    cacheRow(1, 'needle', 'same.mp3', '/previous/library/songs/same.mp3'),
    cacheRow(2, 'needle', './same.mp3'),
    cacheRow(3, 'needle', 'other.mp3'),
    cacheRow(4, 'needle', '../outside.mp3')
  ])
  const result = await engine.query('needle', 1)
  expect(result).toMatchObject({
    indexedCount: 2,
    matchedCount: 2,
    items: [{ filePath: path.resolve('/probe/library/songs/other.mp3') }]
  })
  const same = (await engine.query('same')).items[0]
  expect(same.filePath).toBe(path.resolve('/probe/library/songs/same.mp3'))
  expect((await engine.query('same')).items[0].id).toBe(same.id)
})

it('validates file existence and playlist ownership before opening a search result', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-search-'))
  mocks.state.databaseDir = root
  const song = path.join(root, 'library/songs/track.mp3')
  try {
    await fs.mkdir(path.dirname(song), { recursive: true })
    await fs.writeFile(song, '')
    await expect(engine.validateTarget('list1', song, 'FilterLibrary')).resolves.toBe(true)
    await expect(engine.validateTarget('other', song, 'FilterLibrary')).resolves.toBe(false)
    await expect(engine.validateTarget('list1', song, 'CuratedLibrary')).resolves.toBe(false)
    await fs.unlink(song)
    await expect(engine.validateTarget('list1', song, 'FilterLibrary')).resolves.toBe(false)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

it('discards a verified fast load when the current library changes during its disk check', async () => {
  mocks.verify.mockImplementation(async () => {
    mocks.db = { memory: true }
    mocks.state.databaseDir = '/switched'
    return { cacheIdentityVerified: true, identityDigest: 'old-library', scanData: [{}] }
  })
  expect(await engine.getPlaylistFastLoad('list1')).toMatchObject({ hit: false, items: [] })
})
