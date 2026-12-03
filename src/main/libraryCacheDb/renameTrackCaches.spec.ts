import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyLibraryDbSchema } from '../libraryDbSchema'
import { registerFilePathComparison } from '../filePathComparison'
import { renameTrackCaches } from './renameTrackCaches'

let db: InstanceType<typeof Database>
vi.mock('../libraryDb', () => ({
  getLibraryDb: () => db,
  isSqliteRow: (row: unknown) => !!row && typeof row === 'object'
}))
vi.mock('../store', () => ({
  default: {
    get databaseDir() {
      return path.resolve('/test-db')
    }
  }
}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
const root = path.resolve('/test-db/library/list')
const rootKey = path.join('library', 'list')
const changes = ['a', 'b'].map((name, i) => ({
  fromPath: path.join(root, name),
  toPath: path.join(root, i ? 'a' : 'b')
}))
beforeEach(() => {
  db = new Database(':memory:')
  registerFilePathComparison(db)
  applyLibraryDbSchema(db, 0)
  for (const [i, name] of ['a', 'b'].entries()) {
    db.prepare('INSERT INTO song_cache VALUES (?,?,?,?,?)').run(
      rootKey,
      name,
      10,
      20,
      JSON.stringify({ title: name, bpm: 120 + i })
    )
    db.prepare('INSERT INTO cover_index VALUES (?,?,?,?)').run(
      rootKey,
      name,
      'cover-' + name,
      '.jpg'
    )
    db.prepare('INSERT INTO unified_display_waveform_cache VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(
      rootKey,
      name,
      10,
      20,
      1,
      1,
      2,
      10,
      1,
      1,
      Buffer.from(name),
      0
    )
    db.prepare(
      `INSERT INTO library_stem_assets (library_root,source_signature,file_path,stem_mode,model,status,created_at_ms,updated_at_ms)
      VALUES (?,?,?,'4stems','model','ready',0,0)`
    ).run(path.dirname(root), name, path.join(root, name))
  }
})
afterEach(() => db.close())

it('moves cached metadata, waveform blobs, cover hashes and stems with the recording', async () => {
  // The canonical entry wins when the same file also has an obsolete absolute-path record.
  db.prepare('INSERT INTO cover_index VALUES (?,?,?,?)').run(
    root,
    path.join(root, 'a'),
    'obsolete',
    '.png'
  )
  await renameTrackCaches(root, changes)
  for (const [i, { fromPath, toPath }] of changes.entries()) {
    const before = path.basename(fromPath),
      after = path.basename(toPath)
    const info = db
      .prepare('SELECT info_json FROM song_cache WHERE list_root=? AND file_path=?')
      .get(rootKey, after)
    expect(JSON.parse(String(info?.info_json))).toEqual({
      title: before,
      bpm: 120 + i,
      fileName: after,
      filePath: toPath
    })
    expect(db.prepare('SELECT hash FROM cover_index WHERE file_path=?').get(after)?.hash).toBe(
      'cover-' + before
    )
    expect(
      db.prepare('SELECT payload FROM unified_display_waveform_cache WHERE file_path=?').get(after)
        ?.payload
    ).toEqual(Buffer.from(before))
    expect(
      db.prepare('SELECT file_path FROM library_stem_assets WHERE source_signature=?').get(before)
        ?.file_path
    ).toBe(toPath)
  }
  expect(db.prepare('SELECT COUNT(*) AS n FROM cover_index').get()?.n).toBe(2)
})

it('rolls back earlier cache tables and stem references if a waveform update fails', async () => {
  db.exec(`CREATE TRIGGER reject_move BEFORE UPDATE ON unified_display_waveform_cache
    BEGIN SELECT RAISE(ABORT, 'waveform write failed'); END`)
  await expect(renameTrackCaches(root, changes)).rejects.toThrow('waveform write failed')
  for (const table of ['song_cache', 'cover_index', 'unified_display_waveform_cache']) {
    expect(db.prepare(`SELECT list_root,file_path FROM ${table} ORDER BY file_path`).all()).toEqual(
      ['a', 'b'].map((file_path) => ({ list_root: rootKey, file_path }))
    )
  }
  expect(db.prepare("SELECT hash FROM cover_index WHERE file_path='a'").get()?.hash).toBe('cover-a')
  expect(
    db.prepare("SELECT file_path FROM library_stem_assets WHERE source_signature='a'").get()
      ?.file_path
  ).toBe(changes[0].fromPath)
})

it('clears a vacated destination when the incoming recording has no cached cover', async () => {
  db.prepare("DELETE FROM cover_index WHERE file_path = 'a'").run()
  db.prepare('INSERT INTO cover_index VALUES (?,?,?,?)').run(rootKey, 'c', 'stale', '.jpg')
  db.prepare('INSERT INTO cover_index VALUES (?,?,?,?)').run(
    rootKey,
    'untouched',
    'original',
    '.jpg'
  )
  await renameTrackCaches(root, [
    changes[0],
    { fromPath: changes[1].fromPath, toPath: path.join(root, 'c') }
  ])
  expect(db.prepare('SELECT file_path,hash FROM cover_index ORDER BY file_path').all()).toEqual([
    { file_path: 'c', hash: 'cover-b' },
    { file_path: 'untouched', hash: 'original' }
  ])
})
