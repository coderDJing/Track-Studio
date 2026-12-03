import path from 'node:path'
import { absToCuratedRelative, absToLibraryRelative } from './curatedLibrarySync/paths'
import { renameCuratedSyncFiles } from './curatedLibrarySync/identityDb'
import { applyCuratedLibrarySyncSchema } from './curatedLibrarySync/schema'
import { getLibraryDb } from './libraryDb'
// Run: pnpm exec vitest run src/main/filePathComparison.spec.ts
import { updateRenamedPlaylistReferences } from './services/playlistBatchRenameReferences'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mainFilePathKey, registerFilePathComparison } from './filePathComparison'
import {
  listMixtapeItemsByFilePath,
  listMixtapeFilePathsInUse,
  upsertMixtapeItemHotCuesByFilePath,
  upsertMixtapeItemMemoryCuesByFilePath,
  clearMixtapeItemGridCopiesByFilePath,
  removeMixtapeItemsByFilePath
} from './mixtapeDb'
import { findSetItemsByFilePath, findSetItemsByFilePaths } from './setListDb'

const state = vi.hoisted(() => ({ platform: 'win32', db: null as unknown }))
vi.mock('./store', () => ({ default: { databaseDir: '/test-db' } }))
vi.mock('./libraryDb', () => ({
  getLibraryDb: () => state.db,
  isSqliteRow: (value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
}))
vi.mock('./log', () => ({
  log: {
    error: (...args: unknown[]) => {
      throw new Error(JSON.stringify(args))
    }
  }
}))
vi.mock('./filePathComparison', async (original) => {
  const actual = await original<typeof import('./filePathComparison')>()
  return {
    ...actual,
    mainFilePathKey: (value: string) => actual.mainFilePathKey(value, state.platform)
  }
})
let connection: DatabaseSync
beforeEach(() => {
  connection = new DatabaseSync(':memory:')
  connection.exec(`
    CREATE TABLE mixtape_items (id TEXT PRIMARY KEY, playlist_uuid TEXT, file_path TEXT,
      mix_order INTEGER, origin_playlist_uuid TEXT, origin_path_snapshot TEXT, info_json TEXT, created_at_ms INTEGER);
    CREATE TABLE set_items (id TEXT PRIMARY KEY, playlist_uuid TEXT, file_path TEXT,
      sort_order INTEGER, origin_playlist_uuid TEXT, origin_path_snapshot TEXT, analysis_json TEXT, created_at_ms INTEGER);
  `)
  state.db = {
    exec: (sql: string) => connection.exec(sql),
    prepare: (sql: string) => connection.prepare(sql),
    transaction: (operation: () => unknown) => () => {
      connection.exec('BEGIN')
      try {
        const result = operation()
        connection.exec('COMMIT')
        return result
      } catch (error) {
        connection.exec('ROLLBACK')
        throw error
      }
    }
  }
})
afterEach(() => connection.close())

describe.each([
  { platform: 'win32', stored: 'G:\\音乐\\Ä Track.mp3', query: 'g:/音乐/ä track.mp3' },
  { platform: 'darwin', stored: '/Volumes/音乐/Track.mp3', query: '/Volumes/音乐/Track.mp3' }
])('$platform SQLite path matching', ({ platform, stored, query }) => {
  beforeEach(() => {
    state.platform = platform
    registerFilePathComparison(
      {
        function: (name, options, callback) => {
          connection.function(name, options, callback)
        }
      },
      platform
    )
    connection
      .prepare('INSERT INTO mixtape_items VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)')
      .run('mix-1', 'mix', stored, 1, JSON.stringify({ bpm: 128, hotCues: [], memoryCues: [] }), 1)
    connection
      .prepare('INSERT INTO set_items VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?)')
      .run('set-1', 'set', stored, 1, 1)
  })

  it('finds persisted set and mixtape references across path spellings without rewriting paths', () => {
    expect(listMixtapeItemsByFilePath(query).map((item) => item.filePath)).toEqual([stored])
    expect(listMixtapeFilePathsInUse([query])).toEqual([stored])
    expect(findSetItemsByFilePath(query).map((item) => item.id)).toEqual(['set-1'])
    expect(findSetItemsByFilePaths([query]).map((item) => item.id)).toEqual(['set-1'])
  })

  it('swaps every playlist reference using its original row identity', () => {
    const other = stored.replace('Track', 'Second')
    for (const table of ['mixtape_items', 'set_items']) {
      const insert = connection.prepare(`INSERT INTO ${table} (id,file_path) VALUES (?,?)`)
      insert.run('duplicate', stored)
      insert.run('second', other)
    }
    updateRenamedPlaylistReferences([
      { item: { filePath: query }, targetPath: other },
      { item: { filePath: other }, targetPath: stored }
    ])
    for (const table of ['mixtape_items', 'set_items']) {
      const rows = connection.prepare(`SELECT id,file_path FROM ${table}`).all()
      expect(rows).toHaveLength(3)
      for (const row of rows) expect(row.file_path).toBe(row.id === 'second' ? stored : other)
    }
  })

  it('rolls back both playlists if either reference update fails', () => {
    connection.exec(`CREATE TRIGGER fail_set BEFORE UPDATE ON set_items
      BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
    expect(() =>
      updateRenamedPlaylistReferences([{ item: { filePath: query }, targetPath: 'new' }])
    ).toThrow('test failure')
    for (const table of ['mixtape_items', 'set_items']) {
      expect(connection.prepare(`SELECT file_path FROM ${table}`).get()?.file_path).toBe(stored)
    }
  })

  it('keeps curated sync identities across a swap and rolls back failed writes', () => {
    applyCuratedLibrarySyncSchema(getLibraryDb()!)
    const insert = connection.prepare(`INSERT INTO curated_sync_files
      (file_id,relative_path,parent_uuid,file_name,content_sha256,content_size,
      updated_at_ms,location,location_path) VALUES (?,?, 'list', ?, ?, 10, 1, ?, ?)`)
    insert.run('first', 'A.wav', 'A.wav', 'hash-A', 'curated', 'A.wav')
    insert.run('second', 'B.wav', 'B.wav', 'hash-B', 'curated', 'B.wav')
    insert.run('removed', 'A.wav', 'A.wav', 'hash-old', 'recycle', 'RecycleBin/A.wav')
    const root = path.resolve('/test-db/library/CuratedLibrary')
    const fromA = path.join(root, platform === 'win32' ? 'a.wav' : 'A.wav')
    const fromB = path.join(root, 'B.wav')
    const changes = [
      { fromPath: fromA, toPath: fromB },
      { fromPath: fromB, toPath: path.join(root, 'A.wav') }
    ]
    const records = () =>
      connection
        .prepare(
          `SELECT file_id,relative_path,file_name,location_path,
      content_sha256 FROM curated_sync_files ORDER BY file_id`
        )
        .all()
    const before = records()
    connection.exec(`CREATE TRIGGER fail_second BEFORE UPDATE ON curated_sync_files
      WHEN OLD.file_id = 'second' BEGIN SELECT RAISE(ABORT, 'failed second write'); END`)
    expect(() => renameCuratedSyncFiles(changes)).toThrow('failed second write')
    expect(records()).toEqual(before)
    connection.exec('DROP TRIGGER fail_second')
    renameCuratedSyncFiles(changes)
    expect(records()).toEqual([
      { ...before[0], relative_path: 'B.wav', file_name: 'B.wav', location_path: 'B.wav' },
      before[1],
      { ...before[2], relative_path: 'A.wav', file_name: 'A.wav', location_path: 'A.wav' }
    ])
    const recycle = path.resolve('/test-db/library/RecycleBin')
    renameCuratedSyncFiles([
      { fromPath: path.join(recycle, 'A.wav'), toPath: path.join(recycle, 'Z.wav') }
    ])
    expect(records()[1]).toEqual({ ...before[1], location_path: 'RecycleBin/Z.wav' })
  })

  it('writes hot cues, memory cues and grid cleanup to the actual persisted mixtape row', () => {
    expect(
      upsertMixtapeItemHotCuesByFilePath([{ filePath: query, hotCues: [{ slot: 1, sec: 2 }] }])
        .updated
    ).toBe(1)
    expect(
      upsertMixtapeItemMemoryCuesByFilePath([{ filePath: query, memoryCues: [{ sec: 3 }] }]).updated
    ).toBe(1)
    expect(clearMixtapeItemGridCopiesByFilePath([{ filePath: query }]).updated).toBe(1)
    const info = JSON.parse(
      String(connection.prepare('SELECT info_json FROM mixtape_items').get()?.info_json)
    )
    expect(info.hotCues).toEqual([expect.objectContaining({ slot: 1, sec: 2 })])
    expect(info.memoryCues).toEqual([expect.objectContaining({ sec: 3 })])
    expect(info.bpm).toBeUndefined()
    expect(connection.prepare('SELECT file_path FROM mixtape_items').get()?.file_path).toBe(stored)
  })

  it('removes by file identity while preserving other files', () => {
    expect(removeMixtapeItemsByFilePath('mix', [query]).removed).toBe(1)
    expect(connection.prepare('SELECT COUNT(*) AS count FROM mixtape_items').get()?.count).toBe(0)
  })

  it('keeps macOS case-sensitive files separate and Windows aliases equal', () => {
    const alternate = stored.replace('Track', 'track')
    expect(mainFilePathKey(stored, platform) === mainFilePathKey(alternate, platform)).toBe(
      platform === 'win32'
    )
    if (platform === 'darwin') {
      expect(listMixtapeItemsByFilePath(alternate)).toEqual([])
      expect(findSetItemsByFilePaths([alternate])).toEqual([])
      expect(removeMixtapeItemsByFilePath('mix', [alternate]).removed).toBe(0)
    }
  })
})

it('accepts names beginning with two dots inside a library and excludes sibling paths', () => {
  const library = path.resolve('/test-db/library')
  const curated = path.join(library, 'CuratedLibrary')
  expect(absToCuratedRelative(path.join(curated, '..intro.wav'))).toBe('..intro.wav')
  expect(absToLibraryRelative(path.join(library, '..sets', 'track.wav'))).toBe('..sets/track.wav')
  expect(absToCuratedRelative(path.join(curated, '..', 'track.wav'))).toBeNull()
  expect(absToLibraryRelative(path.join(library, '..', 'track.wav'))).toBeNull()
})
