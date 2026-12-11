import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ISongInfo } from '../../types/globals'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import store from '../store'
import { mainFilePathKey } from '../filePathComparison'
import { loadPlaylistViewSnapshotMeta, savePlaylistViewSnapshot } from './playlistViewSnapshot'
import {
  loadSongCache,
  removeSongCacheEntry,
  replaceSongCache,
  upsertSongCacheEntry
} from './songCache'
import type { SongCacheEntry } from './types'

// Worker 集成测试使用构建产物：先 pnpm run build，再运行本测试。
vi.mock('../workerPath', () => ({
  resolveMainWorkerPath: (_dirname: string, filename: string) =>
    path.resolve('out/main/workers', filename)
}))

const temporaryRoots: string[] = []
const previousDatabaseDir = store.databaseDir

const createSong = (filePath: string, title: string): ISongInfo => ({
  filePath,
  fileName: path.basename(filePath),
  fileFormat: 'MP3',
  cover: null,
  title,
  artist: undefined,
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: 'MPEG'
})

const createLibraryRoot = async (): Promise<{ root: string; listRoot: string }> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-song-cache-replace-'))
  const listRoot = path.join(root, 'library', 'Local', 'Playlist')
  temporaryRoots.push(root)
  await fs.mkdir(listRoot, { recursive: true })
  store.databaseDir = root
  expect(initLibraryDb(root)).not.toBeNull()
  return { root, listRoot }
}

const toEntries = (songs: ISongInfo[]): Map<string, SongCacheEntry> =>
  new Map(
    songs.map((song, index) => [
      song.filePath,
      { size: 100 + index, mtimeMs: 1_000 + index, info: song }
    ])
  )

const loadByPathKey = async (listRoot: string) => {
  const entries = await loadSongCache(listRoot)
  expect(entries).not.toBeNull()
  return new Map(Array.from(entries!, ([file, entry]) => [mainFilePathKey(file), entry]))
}

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousDatabaseDir
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  )
})

describe('replaceSongCache', () => {
  it('updates and removes only changed entries, while preserving an unchanged snapshot', async () => {
    const { listRoot } = await createLibraryRoot()
    const first = path.join(listRoot, 'first.mp3')
    const second = path.join(listRoot, 'second.mp3')
    const initial = toEntries([createSong(first, 'First'), createSong(second, 'Second')])

    await expect(replaceSongCache(listRoot, initial)).resolves.toBe(true)
    expect(
      savePlaylistViewSnapshot({
        songListUUID: 'song-cache-replace',
        listRoot,
        identityDigest: 'identity',
        items: []
      })
    ).not.toBeNull()

    await expect(replaceSongCache(listRoot, initial)).resolves.toBe(true)
    expect(loadPlaylistViewSnapshotMeta('song-cache-replace')?.verifiedAtMs).toBeGreaterThan(0)

    const changed = toEntries([createSong(first, 'First updated')])
    await expect(replaceSongCache(listRoot, changed)).resolves.toBe(true)

    const cache = await loadSongCache(listRoot)
    expect(cache?.size).toBe(1)
    const cachedSong = cache ? [...cache.values()][0] : undefined
    expect(cachedSong?.info.title).toBe('First updated')
    expect(loadPlaylistViewSnapshotMeta('song-cache-replace')?.verifiedAtMs).toBe(0)
  })

  it('can defer snapshot invalidation until the caller saves the matching scan result', async () => {
    const { listRoot } = await createLibraryRoot()
    const filePath = path.join(listRoot, 'track.mp3')
    await replaceSongCache(listRoot, toEntries([createSong(filePath, 'Original')]))
    expect(
      savePlaylistViewSnapshot({
        songListUUID: 'song-cache-deferred',
        listRoot,
        identityDigest: 'identity',
        items: []
      })
    ).not.toBeNull()

    await expect(
      replaceSongCache(listRoot, toEntries([createSong(filePath, 'Updated')]), {
        markSnapshotStale: false
      })
    ).resolves.toBe(true)

    expect(loadPlaylistViewSnapshotMeta('song-cache-deferred')?.verifiedAtMs).toBeGreaterThan(0)
  })

  it('merges fresh scan results without undoing a concurrent reorder or cue edit', async () => {
    const { listRoot } = await createLibraryRoot()
    const file = path.join(listRoot, 'track.mp3')
    const old = {
      ...createSong(file, 'Old title'),
      playlistTrackNumber: 1,
      hotCues: [{ slot: 0, sec: 2 }]
    }
    const baseline = toEntries([old])
    await replaceSongCache(listRoot, baseline)
    const changed = {
      ...baseline.get(file)!,
      info: { ...old, playlistTrackNumber: 3, hotCues: [] }
    }
    await upsertSongCacheEntry(listRoot, file, changed)
    const scan = toEntries([{ ...old, title: 'New title' }])
    await expect(
      replaceSongCache(listRoot, scan, { update: { kind: 'scan', baseline, complete: true } })
    ).resolves.toBe(true)
    expect((await loadByPathKey(listRoot)).get(mainFilePathKey(file))?.info).toMatchObject({
      title: 'New title',
      playlistTrackNumber: 3,
      hotCues: []
    })
  })

  it('keeps newer cache entries and does not revive tracks removed after the scan started', async () => {
    const { listRoot } = await createLibraryRoot()
    const removed = path.join(listRoot, 'removed.mp3')
    const changed = path.join(listRoot, 'changed.mp3')
    const added = path.join(listRoot, 'added.mp3')
    const baseline = toEntries([createSong(removed, 'Removed'), createSong(changed, 'Old copy')])
    await replaceSongCache(listRoot, baseline)
    await removeSongCacheEntry(listRoot, removed)
    for (const [file, info] of [
      [changed, createSong(changed, 'New copy')],
      [added, createSong(added, 'Added')]
    ] as const) {
      await upsertSongCacheEntry(listRoot, file, { size: 500, mtimeMs: 2_000, info })
    }
    await replaceSongCache(listRoot, baseline, {
      update: { kind: 'scan', baseline, complete: true }
    })
    const result = await loadByPathKey(listRoot)
    expect(result.has(mainFilePathKey(removed))).toBe(false)
    expect(result.get(mainFilePathKey(changed))).toMatchObject({
      size: 500,
      info: { title: 'New copy' }
    })
    expect(result.get(mainFilePathKey(added))?.info.title).toBe('Added')
  })

  it('keeps unobserved rows during an incomplete scan and removes them after a complete scan', async () => {
    const { listRoot } = await createLibraryRoot()
    const missing = path.join(listRoot, 'skipped.mp3')
    const baseline = toEntries([createSong(missing, 'Still cached')])
    await replaceSongCache(listRoot, baseline)
    await replaceSongCache(listRoot, new Map(), {
      update: { kind: 'scan', baseline, complete: false }
    })
    expect((await loadByPathKey(listRoot)).has(mainFilePathKey(missing))).toBe(true)
    await replaceSongCache(listRoot, new Map(), {
      update: { kind: 'scan', baseline, complete: true }
    })
    expect((await loadByPathKey(listRoot)).has(mainFilePathKey(missing))).toBe(false)
  })

  it('writes only the requested track number into a concurrently refreshed cache entry', async () => {
    const { listRoot } = await createLibraryRoot()
    const file = path.join(listRoot, 'track.mp3')
    const old = { ...createSong(file, 'Old title'), playlistTrackNumber: 1 }
    const baseline = toEntries([old])
    await replaceSongCache(listRoot, baseline)
    await upsertSongCacheEntry(listRoot, file, {
      size: 999,
      mtimeMs: 123_456,
      info: { ...old, title: 'Latest title', bpm: 125 }
    })
    await replaceSongCache(listRoot, toEntries([{ ...old, playlistTrackNumber: 4 }]), {
      update: { kind: 'track-numbers', baseline, requireFullOrder: true }
    })
    expect((await loadByPathKey(listRoot)).get(mainFilePathKey(file))).toMatchObject({
      size: 999,
      mtimeMs: 123_456,
      info: { title: 'Latest title', bpm: 125, playlistTrackNumber: 4 }
    })
  })

  it('rejects an entire manual reorder if a track was removed since its validation', async () => {
    const { listRoot } = await createLibraryRoot()
    const first = path.join(listRoot, 'first.mp3')
    const removed = path.join(listRoot, 'removed.mp3')
    const one = { ...createSong(first, 'First'), playlistTrackNumber: 1 }
    const two = { ...createSong(removed, 'Removed'), playlistTrackNumber: 2 }
    const baseline = toEntries([one, two])
    await replaceSongCache(listRoot, baseline)
    await removeSongCacheEntry(listRoot, removed)

    await expect(
      replaceSongCache(
        listRoot,
        toEntries([
          { ...two, playlistTrackNumber: 1 },
          { ...one, playlistTrackNumber: 2 }
        ]),
        {
          update: { kind: 'track-numbers', baseline, requireFullOrder: true }
        }
      )
    ).resolves.toBe(false)
    const cache = await loadByPathKey(listRoot)
    expect(cache.get(mainFilePathKey(first))?.info.playlistTrackNumber).toBe(1)
    expect(cache.has(mainFilePathKey(removed))).toBe(false)
  })
})
