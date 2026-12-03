// Run: pnpm exec vitest run src/main/services/libraryMerge/clearSourceCuratedLibrary.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registerFilePathComparison } from '../../filePathComparison'
import { clearSourceCuratedLibrarySubtree } from './clearSourceCuratedLibrary'

let root: string
let playlist: string
let db: InstanceType<typeof Database>
const clear = () => clearSourceCuratedLibrarySubtree({ sourceRoot: root, sourceDb: db })
const nodeExists = () => !!db.prepare("SELECT uuid FROM library_nodes WHERE uuid='p'").get()
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-clear-source-'))
  playlist = path.join(root, 'library', 'CuratedLibrary', 'Playlist')
  await fs.mkdir(playlist, { recursive: true })
  await fs.writeFile(path.join(playlist, 'first.wav'), 'original')
  db = new Database(':memory:')
  db.exec(`
    CREATE TABLE library_nodes (uuid TEXT PRIMARY KEY, parent_uuid TEXT, dir_name TEXT, node_type TEXT, sort_order INTEGER);
    INSERT INTO library_nodes VALUES ('r',NULL,'library','root',0), ('c','r','CuratedLibrary','library',0),
    ('s','r','SetLibrary','library',1), ('b','r','RecycleBin','library',2), ('p','c','Playlist','songList',0);
  `)
})
afterEach(async () => {
  vi.restoreAllMocks()
  db.close()
  await fs.rm(root, { recursive: true, force: true })
})

it('stops before moving tracks or removing nodes when the scan fails', async () => {
  vi.spyOn(fs, 'readdir').mockRejectedValueOnce(
    Object.assign(new Error('denied'), { code: 'EACCES' })
  )
  await expect(clear()).rejects.toMatchObject({ code: 'EACCES' })
  expect(nodeExists()).toBe(true)
  expect(await fs.readFile(path.join(playlist, 'first.wav'), 'utf8')).toBe('original')
})

it.each(['late.flac', 'notes.txt', 'first.wav'])(
  'preserves %s written after the scan and permits a retry',
  async (name) => {
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementationOnce(async (from, to) => {
      await rename(from, to)
      await fs.writeFile(path.join(playlist, name), 'new arrival')
    })
    await expect(clear()).rejects.toThrow('来源库内容已变化')
    expect(nodeExists()).toBe(true)
    expect(await fs.readFile(path.join(playlist, name), 'utf8')).toBe('new arrival')
    expect(await fs.readFile(path.join(root, 'library/RecycleBin/first.wav'), 'utf8')).toBe(
      'original'
    )
    await clear()
    expect(nodeExists()).toBe(false)
  }
)

it.each(['win32', 'darwin'])('keeps SET references under %s path comparison', async (platform) => {
  registerFilePathComparison(db, platform)
  db.exec('CREATE TABLE set_items (id TEXT PRIMARY KEY, file_path TEXT)')
  const audio = path.join(playlist, 'Ä Set.wav')
  await fs.writeFile(audio, 'referenced track')
  const alternate = audio.replace('Ä Set', 'ä set')
  const insert = db.prepare('INSERT INTO set_items VALUES (?,?)')
  insert.run('original', audio)
  insert.run(
    'alternate',
    platform === 'win32' ? alternate.replace(/[/\\]library[/\\]/, '/library\\') : alternate
  )
  await clear()
  const custody = path.join(root, 'library/SetLibrary/__set_custody__/Ä Set.wav')
  expect(db.prepare('SELECT file_path FROM set_items ORDER BY id').all()).toEqual([
    { file_path: platform === 'win32' ? custody : alternate },
    { file_path: custody }
  ])
  expect(await fs.readFile(custody, 'utf8')).toBe('referenced track')
})
