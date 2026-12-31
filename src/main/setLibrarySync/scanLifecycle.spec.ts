// Run: pnpm exec vitest run src/main/setLibrarySync/scanLifecycle.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import Database from 'better-sqlite3'
import store from '../store'
import { closeLibraryDb, getLibraryDbPath, initLibraryDb } from '../libraryDb'
import { insertLibraryNode, loadLibraryNodes, syncLibraryTreeFromDisk } from '../libraryTreeDb'
import { upsertSongCacheEntry } from '../libraryCacheDb/songCache'
import {
  prepareUnifiedDisplayWaveformWrite,
  upsertUnifiedDisplayWaveformCacheEntry
} from '../libraryCacheDb/unifiedDisplayWaveformCache'
import { appendSetItems } from '../setListDb'
import { createPackageWaveformFixture } from '../services/setPackage/waveformTestFixtures'
import * as transfer from '../services/setPackage/waveformTransfer'
import * as setListHandlers from '../ipc/setListHandlers'
import { enqueueSetLibrarySync, stopSetLibrarySync } from './engine'
import { waitForSetScanCleanup } from './scanCleanup'
import { ensureCacheRoot, lockSetCache } from './scanStorage'
import { initializeSetSyncCache } from './treeTransaction'
import { readSetSyncBase, setSetLibrarySyncEnabled } from './state'
import type { SetSyncSnapshot } from '../../shared/setLibrarySync'

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    getPath: () => os.tmpdir(),
    isReady: () => true,
    whenReady: () => Promise.resolve()
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  powerMonitor: { on: vi.fn() },
  BrowserWindow: class {
    static getAllWindows() {
      return []
    }
  },
  screen: {},
  dialog: {},
  nativeImage: {},
  Notification: class {}
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../services/globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../curatedLibrarySync/busyPaths', () => ({
  isPathBusyForRemoteMutation: () => false,
  releaseBusyPathsForRemoteMutation: vi.fn()
}))
vi.mock('../curatedLibrarySync/applyUiNotify', () => ({ notifyTree: vi.fn() }))
vi.mock('../libraryTreeWatcher', () => ({
  beginLibraryTreeWatcherBulkOperation: () => () => {},
  waitForLibraryTreeWatcherIdle: async () => true,
  notifyLibraryFsChanged: vi.fn()
}))
vi.mock('../curatedLibrarySync/queue', () => ({
  enqueueCloudWork: (task: () => Promise<unknown>) => Promise.resolve().then(task)
}))
vi.mock('../curatedLibrarySync/blobTransfer', () => ({
  uploadBlobWithResume: async ({ filePath, size }: { filePath: string; size: number }) => {
    expect((await fs.stat(filePath)).size).toBe(size)
  }
}))
vi.mock('../curatedLibrarySync/apiClient', () => ({
  downloadBlobFile: () => {
    throw new Error('Unexpected download in local-only sync')
  }
}))
// Each test library has an independent remote with no changes from other clients.
vi.mock('./api', () => ({
  setSyncUserKey: () => userKey,
  setSyncRequest: async (endpoint: string, body: SetSyncSnapshot & { baseRevision: number }) =>
    endpoint === 'pull' ? readSetSyncBase(userKey) : { ...body, revision: body.baseRevision + 1 }
}))

const userKey = '99999999-9999-4999-8999-999999999999'
const original = store.databaseDir
let temporary: string
beforeEach(async () => {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-set-lifecycle-'))
})
afterEach(async () => {
  stopSetLibrarySync()
  closeLibraryDb()
  store.databaseDir = original
  vi.restoreAllMocks()
  await waitForSetScanCleanup()
  await fs.remove(temporary)
})

function open(root: string) {
  closeLibraryDb()
  store.databaseDir = root
  if (!initLibraryDb(root)) throw new Error('Temporary library did not open')
}

async function createLibrary(name: string) {
  const root = path.join(temporary, name)
  const setDir = path.join(root, 'library', 'SetLibrary')
  await fs.ensureDir(setDir)
  open(root)
  await syncLibraryTreeFromDisk(root)
  setSetLibrarySyncEnabled(true)
  const parentUuid = loadLibraryNodes()!.find((n) => n.dirName === 'SetLibrary')!.uuid
  const uuid = randomUUID()
  await fs.outputFile(path.join(setDir, 'Friday', '.frkb.uuid'), uuid)
  insertLibraryNode({ uuid, parentUuid, dirName: 'Friday', nodeType: 'setList', order: 1 })
  const list = path.join(root, 'library', 'CuratedLibrary')
  const audio = path.join(list, 'track.mp3')
  await fs.outputFile(audio, 'audio-' + name)
  const stat = await fs.stat(audio)
  const info = {
    filePath: audio,
    fileName: 'track.mp3',
    fileFormat: 'MP3',
    title: name,
    cover: null,
    duration: '2',
    artist: undefined,
    album: undefined,
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: 'MPEG'
  }
  expect(
    await upsertSongCacheEntry(list, audio, {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      info
    })
  ).toBe(true)
  expect(
    await upsertUnifiedDisplayWaveformCacheEntry(list, audio, stat, createPackageWaveformFixture())
  ).toBe(true)
  appendSetItems(uuid, [{ filePath: audio }])
  return { root, audio }
}

async function sync() {
  const result = await enqueueSetLibrarySync()
  expect(['success', 'unchanged'], JSON.stringify(result)).toContain(result.result)
  await waitForSetScanCleanup()
  const { items } = readSetSyncBase(userKey)
  expect(items).toHaveLength(1)
  return items[0]
}

function scanUsage(root: string) {
  const cache = path.join(root, '.set-sync-cache')
  const scans = fs
    .readdirSync(cache, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('scan-'))
  expect(scans).toHaveLength(1)
  const directory = path.join(cache, scans[0].name)
  const bytes = fs
    .readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .reduce((total, file) => {
      const stat = fs.statSync(path.join(directory, file))
      return total + (stat.isFile() ? stat.size : 0)
    }, 0)
  return { directory, bytes }
}

it('reuses one scan per library on repeated sync, restart and A/B switches', async () => {
  const waveforms = vi.spyOn(transfer, 'exportTrackWaveforms')
  const playlists = vi.spyOn(setListHandlers, 'loadSetPlaylistSongs')
  const a = await createLibrary('A')
  expect((await sync()).waveform).toBeTruthy()
  const first = scanUsage(a.root)
  expect(first.bytes).toBeGreaterThan(0)
  await sync()
  stopSetLibrarySync()
  open(a.root)
  await sync()
  const b = await createLibrary('B')
  expect((await sync()).waveform).toBeTruthy()
  const second = scanUsage(b.root)
  for (const library of [a, b, a, b]) {
    open(library.root)
    await sync()
  }
  expect(scanUsage(a.root)).toEqual(first)
  expect(scanUsage(b.root)).toEqual(second)
  expect(waveforms).toHaveBeenCalledTimes(2)
  expect(playlists).toHaveBeenCalledTimes(2)
})

it('rejects old scans after offline waveform and SET cue edits', async () => {
  const { root } = await createLibrary('A')
  let previous = await sync()
  const payload = await prepareUnifiedDisplayWaveformWrite(createPackageWaveformFixture(2))
  for (const edit of ['waveform', 'analysis'] as const) {
    stopSetLibrarySync()
    closeLibraryDb()
    const db = new Database(getLibraryDbPath(root), { fileMustExist: true })
    try {
      if (edit === 'waveform')
        db.prepare('UPDATE unified_display_waveform_cache SET payload = ?').run(payload)
      else
        db.prepare(
          "UPDATE set_items SET analysis_json=json_set(analysis_json,'$.setCues.hotCues',json(?))"
        ).run(JSON.stringify([{ slot: 0, sec: 1 }]))
    } finally {
      db.close()
    }
    open(root)
    const updated = await sync()
    expect(updated[edit]).toBeTruthy()
    expect(updated[edit]).not.toEqual(previous[edit])
    previous = updated
    scanUsage(root)
  }
})

it('rebuilds altered scan files and detects replacement audio after reopening', async () => {
  const { root, audio } = await createLibrary('A')
  const first = await sync()
  stopSetLibrarySync()
  closeLibraryDb()
  await fs.writeFile(path.join(scanUsage(root).directory, first.analysis.sha256), 'damaged')
  open(root)
  expect((await sync()).analysis).toEqual(first.analysis)
  const data = fs.readFileSync(path.join(scanUsage(root).directory, first.analysis.sha256))
  expect(createHash('sha256').update(data).digest('hex')).toBe(first.analysis.sha256)
  stopSetLibrarySync()
  closeLibraryDb()
  const { mtime } = await fs.stat(audio)
  await fs.writeFile(audio + '.new', 'audio-X')
  await fs.utimes(audio + '.new', mtime, mtime)
  await fs.rename(audio + '.new', audio)
  open(root)
  expect((await sync()).audio.sha256).toBe(createHash('sha256').update('audio-X').digest('hex'))
  scanUsage(root)
})

it('rejects a modified manifest and never uses its paths for cleanup', async () => {
  const { root, audio } = await createLibrary('A')
  const item = await sync()
  const old = scanUsage(root)
  stopSetLibrarySync()
  closeLibraryDb()
  const file = path.join(old.directory, 'manifest.json')
  const manifest: { snapshot: SetSyncSnapshot; files: [string, string][] } = await fs.readJson(file)
  manifest.snapshot.items = []
  manifest.files = [[item.analysis.sha256, audio]]
  await fs.writeJson(file, manifest)
  open(root)
  expect(await sync()).toEqual(item)
  expect(scanUsage(root).directory).not.toBe(old.directory)
  expect(await fs.readFile(audio, 'utf8')).toBe('audio-A')
})

it('does not recover a live transaction and reclaims orphan scans on open even with sync disabled', async () => {
  const { root, audio } = await createLibrary('A')
  setSetLibrarySyncEnabled(false)
  const cache = await ensureCacheRoot(root)
  const interrupted = path.join(cache, 'scan-' + randomUUID())
  const journal = path.join(cache, 'tree-journal.json')
  await fs.ensureDir(interrupted)
  await fs.writeJSON(journal, { id: randomUUID(), actions: [] })
  const unlock = lockSetCache(cache)
  try {
    await expect(initializeSetSyncCache(root)).rejects.toThrow('SET_SYNC_BUSY_LIBRARY')
    expect(await fs.pathExists(journal)).toBe(true)
    expect(await fs.pathExists(interrupted)).toBe(true)
  } finally {
    unlock()
  }
  await initializeSetSyncCache(root)
  await waitForSetScanCleanup()
  expect(await fs.pathExists(journal)).toBe(false)
  expect(await fs.pathExists(interrupted)).toBe(false)
  expect(await fs.readFile(audio, 'utf8')).toBe('audio-A')
})
