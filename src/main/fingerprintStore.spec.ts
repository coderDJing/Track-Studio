// Run: pnpm exec vitest run src/main/fingerprintStore.spec.ts
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import Database from 'better-sqlite3'
import { getLibraryDb } from './libraryDb'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  healAndPrepare,
  exportSnapshot,
  getCollectionHashForSync,
  loadList,
  importFromJsonFile,
  readFingerprintFile,
  replaceFingerprintList,
  unionFingerprintListWithStats
} from './fingerprintStore'
import store from './store'

vi.mock('./store', () => ({ default: { songFingerprintList: ['original'], settingConfig: {} } }))
vi.mock('./libraryDb', async (original) => ({
  ...(await original<typeof import('./libraryDb')>()),
  getLibraryDb: vi.fn()
}))
vi.mock('./log', () => ({ log: { error: vi.fn() } }))

let databaseRoot: string
let originalDatabaseDir: string

beforeEach(async () => {
  originalDatabaseDir = store.databaseDir
  databaseRoot = await mkdtemp(path.join(os.tmpdir(), 'frkb-fingerprint-test-'))
  store.databaseDir = databaseRoot
  store.songFingerprintList = ['original']
  store.settingConfig.fingerprintMode = 'pcm'
})

afterEach(async () => {
  store.databaseDir = originalDatabaseDir
  vi.mocked(getLibraryDb).mockReset()
  await rm(databaseRoot, { recursive: true, force: true })
})

const memoryDatabase = () => {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE fingerprints (mode TEXT, hash TEXT, PRIMARY KEY (mode, hash));
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO fingerprints VALUES ('pcm', 'original');
  `)
  vi.mocked(getLibraryDb).mockReturnValue(db)
  return db
}

it('revalidates the file at import and never merges partial or malformed content', async () => {
  const dir = databaseRoot
  const db = memoryDatabase()
  try {
    const file = path.join(dir, 'backup.json')
    await writeFile(file, '["original"]')
    expect(await readFingerprintFile(file)).toEqual(['original'])
    for (const invalid of ['{}', '["new", null]', '[']) {
      await writeFile(file, invalid)
      await expect(importFromJsonFile(file)).rejects.toBeInstanceOf(SyntaxError)
      expect(store.songFingerprintList).toEqual(['original'])
    }
    await writeFile(file, '[]')
    expect(await importFromJsonFile(file)).toEqual({
      mode: 'pcm',
      addedCount: 0,
      alreadyExistingCount: 0,
      totalAfter: 1
    })
  } finally {
    db.close()
  }
})

it('rolls back the list and cache metadata on a failed write, then accepts a retry', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'frkb-fingerprint-db-'))
  const dbPath = path.join(root, 'test.sqlite')
  const db = new Database(dbPath)
  try {
    vi.mocked(getLibraryDb).mockReturnValue(db)
    db.exec(`
      CREATE TABLE fingerprints (mode TEXT, hash TEXT, PRIMARY KEY (mode, hash));
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO fingerprints VALUES ('pcm','original');
      INSERT INTO meta VALUES ('fingerprints_migrated_pcm', '1');
      CREATE TRIGGER fail_cache BEFORE INSERT ON meta WHEN new.key LIKE '%cache%'
      BEGIN SELECT RAISE(ABORT, 'write failed'); END;
    `)
    await expect(replaceFingerprintList([])).rejects.toThrow('write failed')
    expect(store.songFingerprintList).toEqual(['original'])
    expect(db.prepare('SELECT hash FROM fingerprints').all()).toEqual([{ hash: 'original' }])
    expect(db.prepare('SELECT * FROM meta').all()).toEqual([
      { key: 'fingerprints_migrated_pcm', value: '1' }
    ])
    const filePath = path.join(root, 'backup.json')
    await writeFile(filePath, '["imported"]')
    await expect(importFromJsonFile(filePath)).rejects.toThrow('write failed')
    db.exec('DROP TRIGGER fail_cache')
    expect(await importFromJsonFile(filePath)).toMatchObject({ addedCount: 1, totalAfter: 2 })
    const reopened = new Database(dbPath, { readonly: true })
    try {
      expect(reopened.prepare('SELECT hash FROM fingerprints ORDER BY hash').all()).toEqual([
        { hash: 'imported' },
        { hash: 'original' }
      ])
    } finally {
      reopened.close()
    }
  } finally {
    store.songFingerprintList = ['original']
    vi.mocked(getLibraryDb).mockReset()
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps the legacy file when migration fails', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'frkb-fingerprint-legacy-'))
  const originalDir = store.databaseDir
  const db = new Database(':memory:')
  try {
    store.databaseDir = root
    const folder = path.join(root, 'songFingerprint')
    const file = path.join(folder, 'songFingerprint.json')
    await mkdir(folder)
    await writeFile(file, '["original"]')
    vi.mocked(getLibraryDb).mockReturnValue(db)
    await expect(healAndPrepare()).rejects.toThrow()
    expect(await readFile(file, 'utf8')).toBe('["original"]')
  } finally {
    store.databaseDir = originalDir
    vi.mocked(getLibraryDb).mockReset()
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('attributes shared fingerprints to just one concurrent writer', async () => {
  const db = memoryDatabase()
  try {
    const [first, second] = await Promise.all([
      unionFingerprintListWithStats(['shared', 'a', 'a']),
      unionFingerprintListWithStats(['shared', 'b'])
    ])
    expect(first).toMatchObject({
      totalBefore: 1,
      totalAfter: 3,
      addedCount: 2,
      alreadyExistingCount: 0
    })
    expect(second).toMatchObject({
      totalBefore: 3,
      totalAfter: 4,
      addedCount: 1,
      alreadyExistingCount: 1
    })
    expect([...store.songFingerprintList].sort()).toEqual(['a', 'b', 'original', 'shared'])
  } finally {
    store.songFingerprintList = ['original']
    vi.mocked(getLibraryDb).mockReset()
    db.close()
  }
})

it.each(['invalid root JSON', 'invalid file snapshot', 'missing pointed snapshot'])(
  'keeps the migration source and accepts a repaired %s',
  async (scenario) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'frkb-fingerprint-retry-'))
    const originalDir = store.databaseDir
    const db = new Database(':memory:')
    try {
      store.databaseDir = root
      vi.mocked(getLibraryDb).mockReturnValue(db)
      db.exec(`CREATE TABLE fingerprints(mode TEXT, hash TEXT, PRIMARY KEY(mode, hash));
        CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO fingerprints VALUES ('pcm','existing');`)
      const base = path.join(root, 'songFingerprint')
      const version = 'songFingerprintV2_001.json'
      await mkdir(path.join(base, 'file'), { recursive: true })
      const pcm = path.join(base, 'songFingerprint.json')
      const file = path.join(base, 'file', version)
      const pointer = path.join(base, 'file/latest.meta')
      await writeFile(pcm, scenario === 'invalid root JSON' ? '[' : '["pcm"]')
      if (scenario !== 'missing pointed snapshot')
        await writeFile(file, scenario === 'invalid file snapshot' ? '["file",null]' : '["file"]')
      await writeFile(pointer, scenario === 'missing pointed snapshot' ? 'missing.json' : version)
      await expect(healAndPrepare()).rejects.toThrow()
      expect(await readFile(pointer, 'utf8')).toBeTruthy()
      const mode = scenario === 'invalid root JSON' ? 'pcm' : 'file'
      expect(
        db.prepare('SELECT value FROM meta WHERE key=?').get('fingerprints_migrated_' + mode)
      ).toBeUndefined()
      await writeFile(pcm, '["pcm"]')
      await writeFile(file, '["file"]')
      await writeFile(pointer, 'obsolete-snapshot.json')
      await healAndPrepare()
      expect(db.prepare('SELECT hash FROM fingerprints ORDER BY hash').all()).toEqual([
        { hash: 'existing' },
        { hash: 'file' },
        { hash: 'pcm' }
      ])
    } finally {
      store.databaseDir = originalDir
      vi.mocked(getLibraryDb).mockReset()
      db.close()
      await rm(root, { recursive: true, force: true })
    }
  }
)

it('writes hashes into the mode that generated them and leaves the active list untouched', async () => {
  const db = memoryDatabase()
  try {
    db.exec("INSERT INTO fingerprints VALUES ('file', 'existing-file')")
    await unionFingerprintListWithStats(['new-file'], 'file')

    expect(store.songFingerprintList).toEqual(['original'])
    expect((await getCollectionHashForSync('file')).fingerprints).toEqual([
      'existing-file',
      'new-file'
    ])
    expect((await getCollectionHashForSync('pcm')).fingerprints).toEqual(['original'])
    store.settingConfig.fingerprintMode = 'file'
    store.songFingerprintList = await loadList('file')
    await unionFingerprintListWithStats(['new-pcm'], 'pcm')
    expect(store.songFingerprintList).toEqual(['existing-file', 'new-file'])
    expect(await loadList('pcm')).toEqual(['new-pcm', 'original'])
  } finally {
    db.close()
  }
})

it('keeps existing backups and round-trips the selected mode through export and import', async () => {
  const db = memoryDatabase()
  try {
    const name = 'fingerprints.json'
    const occupied = path.join(databaseRoot, name)
    await writeFile(occupied, 'existing backup')
    db.exec("INSERT INTO fingerprints VALUES ('file', 'whole-file');")
    const receipt = await exportSnapshot(databaseRoot, name, 'file')
    expect(receipt).toEqual({
      filePath: path.join(databaseRoot, 'fingerprints(1).json'),
      count: 1,
      mode: 'file'
    })
    expect(await readFile(occupied, 'utf8')).toBe('existing backup')
    expect(JSON.parse(await readFile(receipt.filePath, 'utf8'))).toEqual({
      version: 1,
      fingerprints: ['whole-file'],
      mode: 'file'
    })
    await expect(importFromJsonFile(receipt.filePath, 'pcm')).rejects.toThrow(
      'FINGERPRINT_MODE_MISMATCH'
    )
    expect(await loadList('pcm')).toEqual(['original'])
    const imported = await importFromJsonFile(receipt.filePath, 'file')
    expect(imported).toEqual({
      mode: 'file',
      addedCount: 0,
      alreadyExistingCount: 1,
      totalAfter: 1
    })
    const missing = path.join(databaseRoot, 'removed')
    await expect(exportSnapshot(missing, name, 'file')).rejects.toThrow(
      'FINGERPRINT_EXPORT_DESTINATION_UNAVAILABLE'
    )
  } finally {
    db.close()
  }
})
