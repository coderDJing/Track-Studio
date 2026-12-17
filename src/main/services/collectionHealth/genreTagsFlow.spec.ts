import { afterEach, expect, it, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { parseFile } from 'music-metadata'
import { File } from 'node-taglib-sharp'
import { mainFilePathKey } from '../../filePathComparison'
import store from '../../store'
import { getLibraryDb, closeLibraryDb } from '../../libraryDb'
import { getCoreFsDirName } from '../../coreLibraries'
import { readTrackSongInfo } from '../metadataEditor'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../../libraryCacheDb'
import { startCollectionHealthScan, stopCollectionHealthScan } from './scan'
import { unifyGenreTags } from './unifyGenreTags'
import type { CollectionHealthSnapshot } from '../../../shared/collectionHealth'

vi.mock('../../log', () => ({
  log: { error: console.error, warn: vi.fn(), info: vi.fn(), debug: vi.fn() }
}))
vi.mock('../backgroundOrchestrator', () => ({ requestBackgroundTaskExecution: vi.fn() }))
vi.mock('../playlistViewSnapshotService', () => ({
  invalidatePlaylistViewSnapshotsByPaths: vi.fn()
}))
vi.mock('../keyAnalysisQueue', () => ({ cancelKeyAnalysisForPaths: vi.fn() }))
vi.mock('./duplicateCueReview', () => ({ clearDuplicateCueReviews: vi.fn() }))
vi.mock('./probeWorker', () => ({ cancelCollectionHealthProbes: vi.fn() }))
vi.mock('../../recycleBinService', () => ({}))
vi.mock('../libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))

const ffmpeg =
  process.platform === 'win32'
    ? path.resolve('vendor/ffmpeg/win32-x64/ffmpeg.exe')
    : ['darwin', 'darwin-universal', 'darwin-' + process.arch]
        .map((p) => path.resolve('vendor/ffmpeg', p, 'ffmpeg'))
        .find((p) => existsSync(p))
let root: string
const originalRoot = store.databaseDir
afterEach(async () => {
  stopCollectionHealthScan()
  closeLibraryDb()
  store.databaseDir = originalRoot
  await fs.rm(root, { recursive: true, force: true })
})
const hash = async (p: string) =>
  createHash('sha256')
    .update(await fs.readFile(p))
    .digest('hex')
it.each(['CuratedLibrary', 'FilterLibrary'] as const)(
  'writes only reviewed variants and refreshes the on-disk %s cache',
  async (libraryName) => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'track-genre-flow-'))
    store.databaseDir = root
    const dir = getCoreFsDirName(libraryName)
    const list = path.join(root, 'library', dir, 'Playlist')
    await fs.mkdir(list, { recursive: true })
    const db = getLibraryDb()!
    const insert = db.prepare(
      'INSERT INTO library_nodes(uuid,parent_uuid,dir_name,node_type,sort_order) VALUES (?,?,?,?,1)'
    )
    insert.run('root', null, 'library', 'root')
    insert.run('curated', 'root', dir, 'library')
    insert.run('playlist', 'curated', 'Playlist', 'songList')
    const sources = ['Hip-Hop', 'Hip Hop', 'HipHop', 'Tech House', 'Hip-Hop']
    const paths: string[] = []
    for (const [i, genre] of sources.entries()) {
      const file = path.join(list, 'track-' + i + '.flac')
      paths.push(file)
      execFileSync(ffmpeg!, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=duration=0.2',
        '-metadata',
        'genre=' + genre,
        '-metadata',
        'title=Track ' + i,
        file
      ])
      const info = await readTrackSongInfo(file)
      expect(info?.genre).toBe(genre)
      const stat = await fs.stat(file)
      expect(
        await upsertSongCacheEntry(list, file, {
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          info: { ...info!, hotCues: [{ sec: 0.1, slot: 1 }] }
        })
      ).toBe(true)
    }
    const scan = async () => (await startCollectionHealthScan({ libraryName }))!
    const payloadFor = (s: CollectionHealthSnapshot) => {
      const [group] = s.checks.genreTags.genreGroups!
      return {
        requestId: s.requestId,
        groupKey: group.groupKey,
        genre: 'Hip-Hop',
        tracks: group.variants
          .filter((v) => v.genre !== 'Hip-Hop')
          .flatMap((v) =>
            v.tracks.map((t) => ({
              filePath: t.filePath,
              listRoot: t.listRoot,
              expectedGenre: v.genre
            }))
          )
      }
    }
    const before = await Promise.all(paths.map(hash))
    const first = await scan()
    expect(first.checks.genreTags.hitCount).toBe(1)
    const oldPayload = payloadFor(first)
    expect(oldPayload.tracks).toHaveLength(2)
    const next = await scan()
    expect(await unifyGenreTags(oldPayload, vi.fn())).toBeNull()
    const payload = payloadFor(next)
    expect(await unifyGenreTags({ ...payload, genre: 'House' }, vi.fn())).toBeNull()
    const changedFile = File.createFromPath(paths[2])
    try {
      changedFile.tag.genres = ['Hip.Hop']
      changedFile.save()
    } finally {
      changedFile.dispose()
    }
    const changedHash = await hash(paths[2])
    const staleCache = await loadSongCacheEntry(list, paths[2])
    const applied = await unifyGenreTags(payload, vi.fn())
    expect(applied?.failed.map((f) => ({ ...f, filePath: mainFilePathKey(f.filePath) }))).toEqual([
      { filePath: mainFilePathKey(paths[2]), error: 'REVIEW_CHANGED' }
    ])
    const updates = applied?.updates?.map(({ song }) => ({
      ...song,
      filePath: mainFilePathKey(song.filePath)
    }))
    expect(updates).toEqual(
      expect.arrayContaining([
        { filePath: mainFilePathKey(paths[1]), genre: 'Hip-Hop' },
        { filePath: mainFilePathKey(paths[2]), genre: 'Hip.Hop' }
      ])
    )
    expect((await parseFile(paths[1])).common.genre).toEqual(['Hip-Hop'])
    expect((await loadSongCacheEntry(list, paths[1]))?.info).toMatchObject({
      genre: 'Hip-Hop',
      title: 'Track 1',
      hotCues: [{ sec: 0.1, slot: 1 }]
    })
    expect(await hash(paths[2])).toBe(changedHash)
    for (const i of [0, 3, 4]) expect(await hash(paths[i])).toBe(before[i])

    expect((await parseFile(paths[2])).common.genre).toEqual(['Hip.Hop'])
    const refreshedCache = await loadSongCacheEntry(list, paths[2])
    expect(refreshedCache?.mtimeMs).toBe(staleCache?.mtimeMs)
    expect(refreshedCache?.size).toBe(staleCache?.size)
    expect(refreshedCache?.info.genre).toBe('Hip.Hop')
    const remaining = payloadFor(await scan())
    expect(remaining.tracks[0].expectedGenre).toBe('Hip.Hop')
    expect(remaining.tracks).toHaveLength(1)
    const result = await unifyGenreTags(remaining, vi.fn())
    expect(result?.failed).toEqual([])
    expect(result?.snapshot.checks.genreTags.hitCount).toBe(0)
    expect((await scan()).checks.genreTags.hitCount).toBe(0)
    expect((await parseFile(paths[2])).common.genre).toEqual(['Hip-Hop'])
  }
)
