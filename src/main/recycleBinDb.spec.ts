import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { getLibraryDb } from './libraryDb'
import { applyLibraryDbSchema } from './libraryDbSchema'
import { registerFilePathComparison } from './filePathComparison'
import {
  ensureRecycleBinPathIndex,
  normalizedSongCachePathSql
} from './libraryCacheDb/songCachePathSql'
import {
  deleteRecycleBinRecord,
  deleteRecycleBinRecords,
  getRecycleBinRecord,
  upsertRecycleBinRecords
} from './recycleBinDb'

vi.mock('./libraryDb', async (original) => ({
  ...(await original<typeof import('./libraryDb')>()),
  getLibraryDb: vi.fn()
}))
import { normalizeRecycleBinRecordPathKey, normalizeRecycleBinStoredPath } from './recycleBinDb'

function prepareDatabase(db: InstanceType<typeof Database>) {
  registerFilePathComparison(db)
  db.exec(`CREATE TABLE recycle_bin_records (file_path TEXT PRIMARY KEY, deleted_at_ms INTEGER,
      original_playlist_path TEXT, original_file_name TEXT, source_type TEXT,
      file_id TEXT, content_sha256 TEXT, content_size INTEGER, original_playlist_uuid TEXT)`)
  ensureRecycleBinPathIndex(db)
}

describe('recycle bin persisted paths', () => {
  it('stores relative paths with portable separators', () => {
    expect(normalizeRecycleBinStoredPath('RecycleBin\\Song.mp3')).toBe('RecycleBin/Song.mp3')
    expect(normalizeRecycleBinStoredPath('RecycleBin/Song.mp3')).toBe('RecycleBin/Song.mp3')
  })

  it('preserves absolute paths from either supported platform', () => {
    expect(normalizeRecycleBinStoredPath('C:\\Music\\Song.mp3')).toBe('C:\\Music\\Song.mp3')
    expect(normalizeRecycleBinStoredPath('/Users/me/Music/Song.mp3')).toBe(
      '/Users/me/Music/Song.mp3'
    )
  })

  it('uses Windows case rules and macOS case-sensitive rules', () => {
    expect(normalizeRecycleBinRecordPathKey('RecycleBin\\Song.mp3', 'win32')).toBe(
      'recyclebin/song.mp3'
    )
    expect(normalizeRecycleBinRecordPathKey('RecycleBin\\Song.mp3', 'darwin')).toBe(
      'RecycleBin/Song.mp3'
    )
    expect(normalizeRecycleBinRecordPathKey('RecycleBin/song.mp3', 'darwin')).not.toBe(
      normalizeRecycleBinRecordPathKey('RecycleBin/Song.mp3', 'darwin')
    )
  })
})

it('keeps the latest restore location and file identity across repeated batch entries', () => {
  const db = new Database(':memory:')
  try {
    vi.mocked(getLibraryDb).mockReturnValue(db)
    prepareDatabase(db)
    const filePath = 'RecycleBin/Set.wav'
    expect(
      upsertRecycleBinRecords([
        {
          filePath,
          deletedAtMs: 20,
          originalPlaylistPath: 'Library/A',
          fileId: 'audio-id',
          contentSize: 500
        },
        {
          filePath,
          deletedAtMs: 30,
          originalPlaylistPath: 'Library/B',
          originalPlaylistUuid: 'playlist-b'
        },
        { filePath: 'RecycleBin\\Set.wav', deletedAtMs: 10, originalPlaylistPath: 'Library/C' }
      ])
    ).toBe(2)
    expect(upsertRecycleBinRecords([{ filePath, deletedAtMs: 15 }])).toBe(0)
    expect(getRecycleBinRecord(filePath)).toMatchObject({
      deletedAtMs: 30,
      originalPlaylistPath: 'Library/B',
      originalPlaylistUuid: 'playlist-b',
      fileId: 'audio-id',
      contentSize: 500
    })
    expect(deleteRecycleBinRecord(filePath, 20)).toBe(false)
    expect(getRecycleBinRecord(filePath)?.deletedAtMs).toBe(30)
    expect(deleteRecycleBinRecord(filePath, 30)).toBe(true)
    expect(getRecycleBinRecord(filePath)).toBeNull()
  } finally {
    vi.mocked(getLibraryDb).mockReset()
    db.close()
  }
})

it.each(['win32', 'darwin'])(
  'uses indexed path lookup for mixed legacy separators on %s',
  (platform) => {
    const db = new Database(':memory:')
    vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
    try {
      prepareDatabase(db)
      vi.mocked(getLibraryDb).mockReturnValue(db)
      const insert = db.prepare(
        'INSERT INTO recycle_bin_records(file_path, deleted_at_ms, original_playlist_path, file_id) VALUES (?, ?, ?, ?)'
      )
      insert.run('RecycleBin/sub\\Ä Set.wav', 20, 'Old/Playlist', 'keep-id')
      const path = 'RecycleBin/sub/Ä Set.wav'
      insert.run(path, 10, 'Older/Playlist', 'old-id')
      const otherCase = path.toLowerCase()
      const query = platform === 'win32' ? otherCase : path
      expect(getRecycleBinRecord(query)?.originalPlaylistPath).toBe('Old/Playlist')
      if (platform === 'darwin') expect(getRecycleBinRecord(otherCase)).toBeNull()
      expect(upsertRecycleBinRecords([{ filePath: query, deletedAtMs: 21 }])).toBe(1)
      expect(getRecycleBinRecord(path)?.fileId).toBe('keep-id')
      expect(db.prepare('SELECT count(*) AS n FROM recycle_bin_records').get()).toEqual({ n: 1 })
      const plan = db
        .prepare(
          `EXPLAIN QUERY PLAN SELECT file_path FROM recycle_bin_records
      WHERE ${normalizedSongCachePathSql('file_path')} = ${normalizedSongCachePathSql('?')}
      ORDER BY deleted_at_ms DESC LIMIT 1`
        )
        .all(query)
      expect(plan).toContainEqual(
        expect.objectContaining({
          detail: expect.stringContaining('idx_recycle_bin_path_deleted_at')
        })
      )
      expect(deleteRecycleBinRecords([{ filePath: query, deletedAtMs: 20 }])).toBe(0)
      expect(getRecycleBinRecord(query)?.deletedAtMs).toBe(21)
      expect(deleteRecycleBinRecords([{ filePath: query, deletedAtMs: 21 }])).toBe(1)
      insert.run('RecycleBin/sub\\Ä Set.wav', 22, 'B', 'id-b')
      expect(deleteRecycleBinRecord(query)).toBe(true)
      expect(getRecycleBinRecord(path)).toBeNull()
    } finally {
      vi.unstubAllGlobals()
      vi.mocked(getLibraryDb).mockReset()
      db.close()
    }
  }
)

it('adds the optional playlist identity to existing records without losing the legacy location', () => {
  const db = new Database(':memory:')
  try {
    registerFilePathComparison(db)
    applyLibraryDbSchema(db, 0)
    db.exec('ALTER TABLE recycle_bin_records DROP COLUMN original_playlist_uuid')
    db.prepare(
      'INSERT INTO recycle_bin_records(file_path, deleted_at_ms, original_playlist_path) VALUES (?, ?, ?)'
    ).run('RecycleBin/example.wav', 1, 'FilterLibrary/Old')
    applyLibraryDbSchema(db, 41)
    vi.mocked(getLibraryDb).mockReturnValue(db)
    expect(getRecycleBinRecord('RecycleBin/example.wav')).toMatchObject({
      originalPlaylistPath: 'FilterLibrary/Old',
      originalPlaylistUuid: null
    })
  } finally {
    vi.mocked(getLibraryDb).mockReset()
    db.close()
  }
})
