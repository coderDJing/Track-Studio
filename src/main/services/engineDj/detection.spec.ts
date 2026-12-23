import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { engineDatabasePath, legacyEngineDatabasePath, readLegacyEngineVersion } from './database'
import { probeEngineLibrary } from './detection'

describe('Engine PRIME source detection', () => {
  let root: string
  let file: string
  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'frkb-engine-prime-')))
    file = legacyEngineDatabasePath(root)
    await fs.mkdir(path.dirname(file))
  })
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  function createLibrary(major: number) {
    const db = new DatabaseSync(file)
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE Information(uuid, schemaVersionMajor, schemaVersionMinor, schemaVersionPatch, currentPlayedIndiciator);
      INSERT INTO Information VALUES('legacy', ${major}, 18, 0, 7590900216473608163);
    `)
    return db
  }

  it('reports the actual schema and never creates files on a legacy drive', async () => {
    createLibrary(1).close()
    const original = await fs.readFile(file)
    expect(await probeEngineLibrary(root)).toEqual({
      available: false,
      legacyEngineVersion: '1.18.0'
    })
    expect(await fs.readdir(path.dirname(file))).toEqual(['m.db'])
    expect(await fs.readFile(file)).toEqual(original)
  })

  it('reads pending legacy versions from a private copy and always prefers Database2', async () => {
    const db = createLibrary(1)
    const read = vi.fn(async (root: string) => readLegacyEngineVersion(root))
    try {
      db.exec('UPDATE Information SET schemaVersionMinor=13, schemaVersionPatch=1')
      const journal = await fs.readFile(file + '-wal')
      expect(await probeEngineLibrary(root, read)).toEqual({
        available: false,
        legacyEngineVersion: '1.13.1'
      })
      expect(await fs.readFile(file + '-wal')).toEqual(journal)
      await fs.mkdir(path.dirname(engineDatabasePath(root)))
      new DatabaseSync(engineDatabasePath(root)).close()
      expect(await probeEngineLibrary(root, read)).toEqual({ available: true })
      expect(read).toHaveBeenCalledExactlyOnceWith(root)
    } finally {
      db.close()
    }
  })

  it('does not label missing, unrelated or corrupt files as Engine PRIME', async () => {
    const read = vi.fn(readLegacyEngineVersion)
    await fs.writeFile(path.join(path.dirname(file), 'p.db'), '')
    expect(await probeEngineLibrary(root, read)).toEqual({ available: false })
    expect(read).not.toHaveBeenCalled()
    createLibrary(3).close()
    expect(await probeEngineLibrary(root, read)).toEqual({ available: false })
    await fs.writeFile(file, 'broken')
    expect(await probeEngineLibrary(root, read)).toEqual({ available: false })
  })
})
