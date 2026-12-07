import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeLibraryDb, getLibraryDb, initLibraryDb } from '../../libraryDb'
import store from '../../store'
import { registerFilePathComparison } from '../../filePathComparison'
import { clearIntegrityForRoots, isIntegrityFresh, loadIntegrity, writeIntegrity } from './store'

const temporaryRoots: string[] = []
const previousDatabaseDir = store.databaseDir

const createTemporaryRoot = async (): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-integrity-cache-'))
  temporaryRoots.push(root)
  return root
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  closeLibraryDb()
  store.databaseDir = previousDatabaseDir
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  )
})

describe('collection health integrity cache', () => {
  it('skips stale rows and clears on force recheck scope', async () => {
    const root = await createTemporaryRoot()
    await fs.mkdir(path.join(root, 'library'))
    store.databaseDir = root
    initLibraryDb(root)
    const db = getLibraryDb()
    if (!db) throw new Error('no db')
    registerFilePathComparison(db)
    db.prepare(
      `INSERT INTO song_cache (list_root, file_path, size, mtime_ms, info_json)
       VALUES (?, ?, ?, ?, ?)`
    ).run('library/demo', 'a.flac', 100, 10, JSON.stringify({ filePath: 'C:/music/a.flac' }))

    writeIntegrity({
      listRoot: 'library/demo',
      filePath: 'a.flac',
      size: 100,
      mtimeMs: 10,
      ok: false,
      reason: 'truncated'
    })
    const fresh = loadIntegrity(['library/demo'])
    expect(fresh).toHaveLength(1)
    expect(fresh[0]?.reason).toBe('truncated')
    expect(isIntegrityFresh(fresh[0]!, 100, 10)).toBe(true)
    expect(isIntegrityFresh(fresh[0]!, 101, 10)).toBe(false)

    expect(clearIntegrityForRoots(['library/demo'])).toBe(1)
    expect(loadIntegrity(['library/demo'])).toEqual([])
  })

  it('persists healthy cache rows and rejects size mismatches', async () => {
    const root = await createTemporaryRoot()
    await fs.mkdir(path.join(root, 'library'))
    store.databaseDir = root
    initLibraryDb(root)
    const db = getLibraryDb()
    if (!db) throw new Error('no db')
    registerFilePathComparison(db)
    db.prepare(
      `INSERT INTO song_cache (list_root, file_path, size, mtime_ms, info_json)
       VALUES (?, ?, ?, ?, ?)`
    ).run('library/demo', 'ok.flac', 200, 20, JSON.stringify({ filePath: 'C:/music/ok.flac' }))

    writeIntegrity({
      listRoot: 'library/demo',
      filePath: 'ok.flac',
      size: 200,
      mtimeMs: 20,
      ok: true,
      reason: null
    })
    const rows = loadIntegrity(['library/demo'])
    expect(rows).toEqual([
      {
        listRoot: 'library/demo',
        filePath: 'ok.flac',
        size: 200,
        mtimeMs: 20,
        ok: true,
        reason: null
      }
    ])
    expect(isIntegrityFresh(rows[0]!, 200, 20)).toBe(true)
    expect(isIntegrityFresh(rows[0]!, 201, 20)).toBe(false)
  })
})
