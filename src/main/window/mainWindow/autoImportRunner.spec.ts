// Run: pnpm exec vitest run src/main/window/mainWindow/autoImportRunner.spec.ts
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AutoImportFile, AutoImportRunner } from '../../../shared/autoImport'
import { closeLibraryDb, initLibraryDb, getLibraryDb } from '../../libraryDb'
import { insertLibraryNode } from '../../libraryTreeDb'
import { writeUuidMarker } from '../../libraryTreeDbHelpers'
import { loadSongCacheEntry } from '../../libraryCacheDb'
import { listPlaylistImports } from '../../services/playlistImportBatches'
import FingerprintStore from '../../fingerprintStore'
import store from '../../store'
import { resolveAutoImportPlaylist } from './autoImportTarget'
import { runAutoImport } from './autoImportRunner'

const mocks = vi.hoisted(() => ({
  analyze: vi.fn(),
  enqueue: vi.fn(),
  dirty: vi.fn(),
  snapshot: vi.fn(),
  release: vi.fn()
}))
vi.mock('../../utils', () => ({ getSongsAnalyseResult: mocks.analyze }))
vi.mock('../../services/playlistViewSnapshotService', () => ({
  beginPlaylistViewSnapshotMutationByRoot: mocks.snapshot
}))
vi.mock('../../services/keyAnalysisQueue', () => ({
  enqueueKeyAnalysisList: mocks.enqueue,
  cancelKeyAnalysisForPaths: vi.fn()
}))
vi.mock('../../services/globalSongSearch', () => ({ markGlobalSongSearchDirty: mocks.dirty }))
vi.mock('../../services/libraryMerge/runtime', async () => ({
  ...(await import('../../services/libraryMerge/mutationGate')),
  assertLibraryMergeMutationAllowed: vi.fn()
}))
vi.mock('../../services/songCacheReadWorker', async () => {
  const { readSongCacheRows } = await import('../../libraryCacheDb/songCacheRead')
  return { readSongCacheOffMainThread: readSongCacheRows }
})
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
const prior = { root: store.databaseDir, fingerprints: store.songFingerprintList }
let root: string
let folder: string
let playlist: string
const playlistId = 'list'
beforeEach(async () => {
  vi.clearAllMocks()
  mocks.snapshot.mockReturnValue(mocks.release)
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'auto-import-'))
  const dbRoot = path.join(root, 'isolated')
  folder = path.join(root, 'incoming')
  playlist = path.join(dbRoot, 'library', 'FilterLibrary', 'Club', 'New')
  await fs.mkdir(folder)
  await fs.mkdir(playlist, { recursive: true })
  await writeUuidMarker(playlist, playlistId)
  store.databaseDir = dbRoot
  expect(initLibraryDb(dbRoot)).toBeTruthy()
  insertLibraryNode({ uuid: 'root', parentUuid: null, dirName: 'library', nodeType: 'root' })
  insertLibraryNode({
    uuid: 'filter',
    parentUuid: 'root',
    dirName: 'FilterLibrary',
    nodeType: 'library'
  })
  insertLibraryNode({ uuid: 'dir', parentUuid: 'filter', dirName: 'Club', nodeType: 'dir' })
  insertLibraryNode({ uuid: playlistId, parentUuid: 'dir', dirName: 'New', nodeType: 'songList' })
})
afterEach(async () => {
  vi.restoreAllMocks()
  closeLibraryDb()
  store.databaseDir = prior.root
  store.songFingerprintList = prior.fingerprints
  await fs.rm(root, { recursive: true, force: true })
})

async function file(name: string, hash: string): Promise<AutoImportFile> {
  const source = path.join(folder, name)
  await fs.writeFile(source, hash)
  const { size, mtimeMs } = await fs.stat(source)
  return { path: source, size, mtimeMs, revision: hash, fingerprint: { mode: 'pcm', hash } }
}
const job = (...files: AutoImportFile[]): Parameters<AutoImportRunner>[0] => ({
  playlistId,
  files,
  analyze: true,
  deduplicate: true,
  validate: async () => true
})

it('preserves sources and existing files, checks preflight hashes again and records only successfully added tracks', async () => {
  expect(await resolveAutoImportPlaylist(playlistId)).toEqual({
    absPath: playlist,
    name: 'Club / New'
  })
  const a = await file('a.mp3', 'one')
  const b = await file('b.mp3', 'one')
  const c = await file('c.mp3', 'old')
  const d = await file('d.mp3', 'two')
  const kept = path.join(playlist, 'a.mp3')
  const paths = [path.join(playlist, 'a (1).mp3'), path.join(playlist, 'd.mp3')]
  await fs.writeFile(kept, 'existing')
  await FingerprintStore.unionFingerprintListWithStats(['old'], 'pcm')
  expect(await runAutoImport(job(a, b, c, d), 'pcm')).toEqual({
    imported: [a.path, d.path],
    duplicates: [b.path, c.path],
    failed: []
  })
  expect(mocks.analyze).not.toHaveBeenCalled()
  expect((await FingerprintStore.getFingerprintListForMode('pcm')).sort()).toEqual([
    'old',
    'one',
    'two'
  ])
  expect(await fs.readFile(kept, 'utf8')).toBe('existing')
  expect(await fs.readFile(paths[0], 'utf8')).toBe('one')
  expect((await fs.readdir(folder)).sort()).toEqual(['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'])
  expect(mocks.enqueue).toHaveBeenCalledWith(paths, 'background', { source: 'background' })
  expect(mocks.dirty).toHaveBeenCalledWith('importSongs', { songListUUID: playlistId })
  expect(mocks.snapshot).toHaveBeenCalledWith(playlist)
  expect(mocks.release).toHaveBeenCalledOnce()
  const info = (await loadSongCacheEntry(playlist, paths[0]))?.info
  expect(info?.playlistTrackNumber).toBe(2)
  expect(info?.addedAtMs).toEqual(expect.any(Number))
  expect(listPlaylistImports(playlist, playlistId)).toHaveLength(1)
})
it('recalculates a stale fingerprint mode and rejects an unreadable file', async () => {
  const a = await file('a.mp3', 'one')
  const b = await file('b.mp3', 'two')
  mocks.analyze.mockResolvedValueOnce({
    songsAnalyseResult: [{ file_path: a.path, sha256_Hash: 'actual' }],
    errorSongsAnalyseResult: [{ file_path: b.path, sha256_Hash: 'error' }]
  })
  expect(await runAutoImport(job(a, b), 'file')).toEqual({
    imported: [a.path],
    duplicates: [],
    failed: [b.path]
  })
  expect(mocks.analyze).toHaveBeenCalledWith([a.path, b.path], expect.any(Function), 'file')
  expect(await FingerprintStore.getFingerprintListForMode('file')).toEqual(['actual'])
  expect(await FingerprintStore.getFingerprintListForMode('pcm')).toEqual([])
})
it('runs without fingerprint or analysis work if both are disabled', async () => {
  const a = await file('a.mp3', 'one')
  const b = await file('b.mp3', 'one')
  const reading = vi.spyOn(FingerprintStore, 'getFingerprintListForMode')
  expect(await runAutoImport({ ...job(a, b), analyze: false, deduplicate: false }, 'pcm')).toEqual({
    imported: [a.path, b.path],
    duplicates: [],
    failed: []
  })
  expect(reading).not.toHaveBeenCalled()
  expect(mocks.analyze).not.toHaveBeenCalled()
  expect(mocks.enqueue).not.toHaveBeenCalled()
  expect(await FingerprintStore.getFingerprintListForMode('pcm')).toEqual([])
})
it('does not consume a batch fingerprint until its source stays stable across the copy', async () => {
  const a = await file('a.mp3', 'one')
  const b = await file('b.mp3', 'one')
  let checks = 0
  const req = job(a, b)
  req.validate = async (item) => item !== a || ++checks === 1
  expect(await runAutoImport(req, 'pcm')).toEqual({
    imported: [b.path],
    duplicates: [],
    failed: [a.path]
  })
  expect((await fs.readdir(playlist)).sort()).toEqual(['.frkb.uuid', 'b.mp3'])
  expect(await fs.readFile(a.path, 'utf8')).toBe('one')
})
it('rolls back only this batch when fingerprint persistence fails', async () => {
  const a = await file('a.mp3', 'one')
  const kept = path.join(playlist, 'a.mp3')
  await fs.writeFile(kept, 'existing')
  vi.spyOn(FingerprintStore, 'unionFingerprintListWithStats').mockRejectedValueOnce(
    Error('db busy')
  )
  expect(await runAutoImport(job(a), 'pcm')).toEqual({
    imported: [],
    duplicates: [],
    failed: [a.path]
  })
  expect((await fs.readdir(playlist)).sort()).toEqual(['.frkb.uuid', 'a.mp3'])
  expect(await fs.readFile(kept, 'utf8')).toBe('existing')
  expect(await fs.readFile(a.path, 'utf8')).toBe('one')
  expect(mocks.enqueue).not.toHaveBeenCalled()
  expect(listPlaylistImports(playlist, playlistId)).toHaveLength(0)
  expect(await loadSongCacheEntry(playlist, path.join(playlist, 'a (1).mp3'))).toBeFalsy()
})
it('keeps the published audio if a background analysis notification fails after commit', async () => {
  const a = await file('a.mp3', 'one')
  mocks.enqueue.mockImplementationOnce(() => {
    throw Error('stopped')
  })
  expect(await runAutoImport(job(a), 'pcm')).toEqual({
    imported: [a.path],
    duplicates: [],
    failed: []
  })
  expect(await fs.readFile(path.join(playlist, 'a.mp3'), 'utf8')).toBe('one')
  expect(await FingerprintStore.getFingerprintListForMode('pcm')).toEqual(['one'])
})
it.each(['marker', 'database', 'changed-directory', 'source-growth'])(
  'stops a %s change during staging',
  async (cause) => {
    const a = await file('a.mp3', 'one')
    let checks = 0
    const req = job(a)
    req.validate = async () => {
      if (++checks === 2) {
        if (cause === 'marker')
          await fs.writeFile(path.join(playlist, '.frkb.uuid'), 'else', { flag: 'r+' })
        if (cause === 'database')
          getLibraryDb()!.exec("UPDATE library_nodes SET dir_name='Other' WHERE uuid='list'")
        if (cause === 'changed-directory') {
          await fs.rename(playlist, playlist + '-old')
          await fs.mkdir(playlist)
          await writeUuidMarker(playlist, playlistId)
        }
        if (cause === 'source-growth') await fs.appendFile(a.path, 'more')
      }
      return true
    }
    expect(await runAutoImport(req, 'pcm')).toEqual({
      imported: [],
      duplicates: [],
      failed: [a.path]
    })
    expect(await fs.readdir(playlist)).toEqual(['.frkb.uuid'])
    if (cause === 'changed-directory')
      expect(await fs.readdir(playlist + '-old')).toEqual(['.frkb.uuid'])
    expect(
      (await fs.readdir(store.databaseDir)).some((name) => name.startsWith('.frkb-import-'))
    ).toBe(false)
    expect(await FingerprintStore.getFingerprintListForMode('pcm')).toEqual([])
    expect(mocks.enqueue).not.toHaveBeenCalled()
  }
)
it.each(['cycle', 'escape', 'type', 'library', 'link'])(
  'rejects an invalid target (%s)',
  async (cause) => {
    const db = getLibraryDb()!
    if (cause === 'cycle') db.exec("UPDATE library_nodes SET parent_uuid='dir' WHERE uuid='dir'")
    if (cause === 'escape')
      db.exec("UPDATE library_nodes SET dir_name='../Unsafe' WHERE uuid='dir'")
    if (cause === 'type') db.exec("UPDATE library_nodes SET node_type='dir' WHERE uuid='list'")
    if (cause === 'library')
      db.exec("UPDATE library_nodes SET dir_name='CuratedLibrary' WHERE uuid='filter'")
    if (cause === 'link') {
      const parent = path.dirname(playlist)
      const other = path.join(root, 'elsewhere')
      await fs.rename(parent, other)
      await fs.symlink(other, parent, 'junction')
    }
    expect(await resolveAutoImportPlaylist(playlistId)).toBeNull()
    await expect(runAutoImport(job(await file('a.mp3', 'one')), 'pcm')).rejects.toThrow(
      'missing-playlist'
    )
    expect(mocks.snapshot).not.toHaveBeenCalled()
  }
)
