// Run: pnpm exec vitest run src/main/libraryCacheDb/purgePollutedSetSongFields.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ISongInfo } from '../../types/globals'
import { closeLibraryDb, getLibraryDb, initLibraryDb } from '../libraryDb'
import store from '../store'
import { loadPlaylistViewSnapshot, savePlaylistViewSnapshot } from './playlistViewSnapshot'
import {
  purgePollutedSetSongFields,
  SONG_CACHE_SET_FIELDS_PURGED_META_KEY
} from './purgePollutedSetSongFields'
import { loadSongCacheEntry, upsertSongCacheEntry } from './songCache'
import { normalizeSongCacheInfoForStorage } from './songCacheInfoStorage'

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

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousDatabaseDir
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  )
})

describe('SET-only song fields isolation in song_cache and playlist_view_snapshot', () => {
  it('strips setItemId and orderBlockId when normalizing or writing cache and snapshots', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-purge-set-fields-'))
    const listRoot = path.join(root, 'library', 'CuratedLibrary', 'Techno')
    temporaryRoots.push(root)
    await fs.mkdir(listRoot, { recursive: true })
    store.databaseDir = root
    expect(initLibraryDb(root)).not.toBeNull()

    const filePath = path.join(listRoot, 'track.mp3')
    const polluted: ISongInfo = {
      ...createSong(filePath, 'Track'),
      setItemId: 'set-item-1',
      orderBlockId: 'block-1'
    }

    const normalized = normalizeSongCacheInfoForStorage(polluted, filePath)
    expect(normalized).not.toHaveProperty('setItemId')
    expect(normalized).not.toHaveProperty('orderBlockId')

    await expect(
      upsertSongCacheEntry(listRoot, filePath, { size: 100, mtimeMs: 1_000, info: polluted })
    ).resolves.toBe(true)
    const entry = await loadSongCacheEntry(listRoot, filePath)
    expect(entry?.info).not.toHaveProperty('setItemId')
    expect(entry?.info).not.toHaveProperty('orderBlockId')

    expect(
      savePlaylistViewSnapshot({
        songListUUID: 'curated-playlist',
        listRoot,
        identityDigest: 'digest-1',
        items: [polluted],
        missingWaveformFilePaths: []
      })
    ).not.toBeNull()
    const snapshot = loadPlaylistViewSnapshot('curated-playlist')
    expect(snapshot?.items[0]).not.toHaveProperty('setItemId')
    expect(snapshot?.items[0]).not.toHaveProperty('orderBlockId')
  })

  it('purges legacy polluted orderBlockId and setItemId from existing SQLite tables once', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-purge-legacy-set-fields-'))
    const listRoot = path.join(root, 'library', 'CuratedLibrary', 'House')
    temporaryRoots.push(root)
    await fs.mkdir(listRoot, { recursive: true })
    store.databaseDir = root
    const db = initLibraryDb(root)
    expect(db).not.toBeNull()
    if (!db) throw new Error('expected library db')

    const filePath = path.join(listRoot, 'legacy.mp3')
    db.prepare('DELETE FROM meta WHERE key = ?').run(SONG_CACHE_SET_FIELDS_PURGED_META_KEY)
    db.prepare(
      'INSERT INTO song_cache (list_root, file_path, size, mtime_ms, info_json) VALUES (?, ?, ?, ?, ?)'
    ).run(
      'library/CuratedLibrary/House',
      'legacy.mp3',
      123,
      456,
      JSON.stringify({
        ...createSong(filePath, 'Legacy'),
        orderBlockId: 'legacy-block',
        setItemId: 'legacy-item'
      })
    )
    db.prepare(
      `INSERT INTO playlist_view_snapshot
       (song_list_uuid, list_root, revision, identity_digest, item_count, items_json, missing_waveform_json, built_at_ms, verified_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)`
    ).run(
      'curated-house',
      'library/CuratedLibrary/House',
      1,
      'digest',
      1,
      JSON.stringify([
        {
          ...createSong(filePath, 'Legacy'),
          orderBlockId: 'legacy-block',
          setItemId: 'legacy-item'
        }
      ]),
      1_000,
      1_000
    )
    db.prepare(
      'INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order) VALUES (?, NULL, ?, ?, 0)'
    ).run('set-list-1', 'Friday Set', 'setList')
    db.prepare(
      `INSERT INTO set_items
       (id, playlist_uuid, file_path, sort_order, analysis_json, created_at_ms)
       VALUES (?, ?, ?, 1, ?, 1000)`
    ).run(
      'set-row-1',
      'set-list-1',
      filePath,
      JSON.stringify({ bpm: 128, orderBlockId: 'legacy-block', setItemId: 'set-row-1' })
    )

    purgePollutedSetSongFields(db)

    const cacheRow = getLibraryDb()!
      .prepare<{ info_json: string }>('SELECT info_json FROM song_cache LIMIT 1')
      .get()
    expect(JSON.parse(cacheRow!.info_json)).not.toHaveProperty('orderBlockId')
    expect(JSON.parse(cacheRow!.info_json)).not.toHaveProperty('setItemId')

    const snapshotRow = getLibraryDb()!
      .prepare<{ items_json: string }>('SELECT items_json FROM playlist_view_snapshot LIMIT 1')
      .get()
    const snapshotItems = JSON.parse(snapshotRow!.items_json) as ISongInfo[]
    expect(snapshotItems[0]).not.toHaveProperty('orderBlockId')
    expect(snapshotItems[0]).not.toHaveProperty('setItemId')

    const setItemRow = getLibraryDb()!
      .prepare<{ analysis_json: string }>('SELECT analysis_json FROM set_items LIMIT 1')
      .get()
    expect(JSON.parse(setItemRow!.analysis_json)).toEqual({ bpm: 128 })
  })
})
