// Run: pnpm exec vitest run src/main/setLibrarySync/sync.spec.ts
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'

import { registerHotCueHandlers } from '../ipc/hotCueHandlers'
import { registerMemoryCueHandlers } from '../ipc/memoryCueHandlers'
import { loadSongCacheEntry } from '../libraryCacheDb/songCache'

const cueHandlers = vi.hoisted(
  () => new Map<string, (event: null, payload: Record<string, unknown>) => Promise<unknown>>()
)
vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    getPath: () => os.tmpdir(),
    isReady: () => true,
    whenReady: () => Promise.resolve()
  },
  ipcMain: {
    handle: (
      name: string,
      handler: (event: null, payload: Record<string, unknown>) => Promise<unknown>
    ) => cueHandlers.set(name, handler),
    on: () => {}
  },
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
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: () => {} }))
const busyTrackState = vi.hoisted(() => ({
  busyPaths: new Set<string>(),
  releaseMock: vi.fn(async (paths: readonly string[]) => {
    for (const item of paths) busyTrackState.busyPaths.delete(item)
  })
}))
vi.mock('../curatedLibrarySync/busyPaths', () => ({
  isPathBusyForRemoteMutation: (filePath: string) => busyTrackState.busyPaths.has(filePath),
  releaseBusyPathsForRemoteMutation: (paths: readonly string[]) => busyTrackState.releaseMock(paths)
}))
vi.mock('../curatedLibrarySync/applyUiNotify', () => ({ notifyTree: vi.fn() }))
vi.mock('../libraryTreeWatcher', () => ({
  beginLibraryTreeWatcherBulkOperation: () => () => {},
  waitForLibraryTreeWatcherIdle: async () => true,
  notifyLibraryFsChanged: () => {}
}))
vi.mock('../curatedLibrarySync/apiClient', () => ({
  downloadBlobFile: vi.fn(() => {
    throw new Error('unexpected download')
  })
}))

import store from '../store'
import { closeLibraryDb, getLibraryDb, initLibraryDb } from '../libraryDb'
import { syncLibraryTreeFromDisk, insertLibraryNode, loadLibraryNodes } from '../libraryTreeDb'
import {
  appendSetItems,
  editSetOrderBlocks,
  listSetItemsByPlaylist,
  loadSetOrderBlocks,
  reorderSetPlaylistItems
} from '../setListDb'
import { upsertSongCacheEntry } from '../libraryCacheDb/songCache'
import * as setListHandlers from '../ipc/setListHandlers'
import { emptySetSnapshot, mergeSetSnapshots } from '../../shared/setLibrarySync'
import { scanSetLibrary, type SetLocalScan } from './scan'
import { applySetSnapshot, getSetAsset } from './apply'
import { getSetDownloadDirectory } from './downloadCache'
import { downloadBlobFile } from '../curatedLibrarySync/apiClient'
import { commitSetTree, recoverSetTreeTransaction } from './treeTransaction'
import { writeSetSyncBase, readSetSyncBase } from './state'
import type { ISongInfo } from '../../types/globals'
import { createPackageWaveformFixture } from '../services/setPackage/waveformTestFixtures'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import { getSetCustodyDirAbs } from '../services/setCustody'
import { changeAnalysisLocks, listAnalysisLocks } from '../services/analysisLocks'
import {
  upsertUnifiedDisplayWaveformCacheEntry,
  loadUnifiedDisplayWaveformCacheData
} from '../libraryCacheDb/unifiedDisplayWaveformCache'

const originalRoot = store.databaseDir
const { loadSetPlaylistSongs } = setListHandlers
let temporary: string
const coreDirNames = {
  FilterLibrary: 'FilterLibrary',
  CuratedLibrary: 'CuratedLibrary',
  SetLibrary: 'SetLibrary',
  MixtapeLibrary: 'MixtapeLibrary',
  RecordingLibrary: 'RecordingLibrary',
  RecycleBin: 'RecycleBin'
}
const userKey = '99999999-9999-4999-8999-999999999999'
const signal = () => new AbortController().signal
const open = async (root: string) => {
  closeLibraryDb()
  store.databaseDir = root
  await fs.ensureDir(path.join(root, 'library', 'SetLibrary'))
  if (!initLibraryDb(root)) throw new Error('test DB did not open')
  await syncLibraryTreeFromDisk(root, { coreDirNames })
}
const scan = async () => {
  try {
    return await scanSetLibrary(signal())
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'SET_SYNC_LOCAL_CHANGED') throw error
    return scanSetLibrary(signal())
  }
}
beforeEach(async () => {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-set-cloud-'))
})
afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = originalRoot
  await fs.remove(temporary)
  vi.restoreAllMocks()
})

async function buildSource() {
  const root = path.join(temporary, 'A')
  await open(root)
  const setRoot = loadLibraryNodes()!.find((n) => n.dirName === 'SetLibrary')!
  const playlist = randomUUID()
  await fs.ensureDir(path.join(root, 'library', 'SetLibrary', 'Friday'))
  insertLibraryNode({
    uuid: playlist,
    parentUuid: setRoot.uuid,
    dirName: 'Friday',
    nodeType: 'setList',
    order: 1
  })
  const audio = path.join(root, 'library', 'CuratedLibrary', 'track.mp3')
  await fs.outputFile(audio, Buffer.from('test audio bytes'))
  const stat = await fs.stat(audio)
  const song: ISongInfo = {
    filePath: audio,
    fileName: 'track.mp3',
    fileFormat: 'MP3',
    title: 'Track',
    duration: '180',
    artist: undefined,
    album: undefined,
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: 'MPEG',
    cover: null,
    hotCues: [{ slot: 0, sec: 5, label: 'Intro' }],
    memoryCues: [],
    beatGridMap:
      createSongBeatGridMapV2FromFixedGrid({
        bpm: 128,
        firstBeatMs: 125,
        downbeatBeatOffset: 0,
        source: 'manual'
      }) || undefined,
    beatGridAlgorithmVersion: 1
  }
  expect(
    await upsertSongCacheEntry(path.dirname(audio), audio, {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      info: song
    })
  ).toBe(true)
  expect(
    await upsertUnifiedDisplayWaveformCacheEntry(
      path.dirname(audio),
      audio,
      stat,
      createPackageWaveformFixture(1)
    )
  ).toBe(true)
  const cues = { hotCues: song.hotCues!, memoryCues: song.memoryCues! }
  const rows = appendSetItems(playlist, [
    { filePath: audio, cues },
    { filePath: audio, cues }
  ])
  return { root, playlist, audio, rows, scan: await scan() }
}
function shareAssets(source: SetLocalScan, receiver: SetLocalScan) {
  for (const [sha, file] of source.files) receiver.files.set(sha, file)
}

it('freezes legacy Cue data on first display and never refills deliberately cleared rows', async () => {
  const a = await buildSource()
  const id = a.rows[0].id
  const db = getLibraryDb()!
  db.prepare('UPDATE set_items SET analysis_json = NULL WHERE id = ?').run(id)
  const legacy = await loadSetPlaylistSongs(a.playlist, false, {
    requireComplete: true,
    initializeCues: true
  })
  expect(legacy.scanData[0].hotCues).toMatchObject([{ slot: 0, sec: 5 }])
  registerHotCueHandlers()
  await cueHandlers.get('song:delete-hot-cue')!(null, { setItemId: id, filePath: a.audio, slot: 0 })
  const result = await loadSetPlaylistSongs(a.playlist)
  expect(result.scanData[0].hotCues).toEqual([])
  expect(result.scanData[1].hotCues).toMatchObject([{ slot: 0, sec: 5 }])
})

it('persists Hot and Memory loop fractions and a single Active Loop through the player IPC', async () => {
  registerHotCueHandlers()
  registerMemoryCueHandlers()
  const { root, audio, rows } = await buildSource()
  await syncLibraryTreeFromDisk(root, { coreDirNames })
  const folder = 'Loops'
  const localAudio = path.join(path.dirname(audio), folder, path.basename(audio))
  await fs.copy(audio, localAudio)
  insertLibraryNode({
    uuid: randomUUID(),
    parentUuid: loadLibraryNodes()!.find((node) => node.dirName === 'CuratedLibrary')!.uuid,
    dirName: folder,
    nodeType: 'songList',
    order: 1
  })
  for (const setItemId of [undefined, rows[0].id]) {
    const filePath = setItemId ? audio : localAudio
    const invoke = (name: string, fields: Record<string, unknown> = {}) =>
      cueHandlers.get('song:' + name)!(null, { filePath, setItemId, ...fields })
    const short = { sec: 30, isLoop: true, loopEndSec: 30.25, loopNumerator: 1, loopDenominator: 2 }
    const long = { ...short, loopEndSec: 34, loopNumerator: 8, loopDenominator: 1 }
    await invoke('set-hot-cue', { slot: 3, ...short })
    await invoke('add-memory-cue', short)
    await invoke('add-memory-cue', long)
    const toggle = (loopEndSec: number, activeLoop: boolean) =>
      invoke('add-memory-cue', { sec: 30, isLoop: true, loopEndSec, activeLoop })
    await toggle(30.25, true)
    await toggle(34, true)
    await expect(toggle(32, true)).rejects.toThrow('Memory Loop')
    expect(await invoke('get-hot-cues')).toContainEqual(
      expect.objectContaining({ slot: 3, ...short })
    )
    expect(await invoke('get-memory-cues')).toMatchObject([
      { ...short, activeLoop: false },
      { ...long, activeLoop: true }
    ])
    await toggle(34, false)
    expect(await invoke('get-memory-cues')).toMatchObject([
      { ...short, activeLoop: false },
      { ...long, activeLoop: false }
    ])
  }
})

it('isolates SET Cue edits on repeated paths across refresh, sync and source updates', async () => {
  registerHotCueHandlers()
  registerMemoryCueHandlers()
  const a = await buildSource()
  const [first, second] = appendSetItems(a.playlist, [
    { filePath: a.audio, analysis: { hotCues: [{ slot: 2, sec: 7 }], memoryCues: [{ sec: 10 }] } },
    { filePath: a.audio, analysis: null }
  ])
  const read = async () => (await loadSetPlaylistSongs(a.playlist)).scanData.slice(-2)
  const invoke = (name: string, setItemId: string, fields: Record<string, unknown> = {}) =>
    cueHandlers.get('song:' + name)!(null, { filePath: a.audio, setItemId, ...fields })
  expect(await read()).toMatchObject([
    { hotCues: [{ slot: 2, sec: 7 }], memoryCues: [{ sec: 10 }] },
    { hotCues: [], memoryCues: [] }
  ])
  await invoke('set-hot-cue', second.id, { slot: 2, sec: 32, isLoop: true, loopEndSec: 40 })
  await invoke('add-memory-cue', second.id, { sec: 52 })
  await invoke('delete-hot-cue', first.id, { slot: 2 })
  await invoke('delete-memory-cue', first.id, { sec: 10 })
  expect(await invoke('get-hot-cues', first.id)).toEqual([])
  expect(await invoke('get-memory-cues', second.id)).toMatchObject([{ sec: 52 }])
  await expect(
    invoke('set-hot-cue', second.id, { filePath: a.audio + '.other', slot: 0, sec: 2 })
  ).rejects.toThrow()
  await expect(invoke('add-memory-cue', 'gone', { sec: 2 })).rejects.toThrow()
  const expected = [
    { setItemId: first.id, hotCues: [], memoryCues: [] },
    {
      setItemId: second.id,
      hotCues: [{ slot: 2, sec: 32, isLoop: true, loopEndSec: 40 }],
      memoryCues: [{ sec: 52 }]
    }
  ]
  expect(await read()).toMatchObject(expected)
  const source = await loadSongCacheEntry(path.dirname(a.audio), a.audio)
  expect(source?.info.hotCues).toMatchObject([{ slot: 0, sec: 5 }])
  expect(source?.info.memoryCues).toEqual([])
  await upsertSongCacheEntry(path.dirname(a.audio), a.audio, {
    ...source!,
    info: { ...source!.info, hotCues: [{ slot: 6, sec: 100 }], memoryCues: [{ sec: 80 }] }
  })
  expect(await read()).toMatchObject(expected)
  const updated = await scan()
  await open(path.join(temporary, 'independent-cues'))
  const b = await scan()
  shareAssets(updated, b)
  await applySetSnapshot(b, updated.snapshot, userKey, signal(), () => {})
  const restored = await read()
  expect(restored).toMatchObject(expected)
  expect(restored[0].filePath).toBe(restored[1].filePath)
  expect((await scan()).snapshot.items).toEqual(updated.snapshot.items)
})

it('moves a complete SET to another library as custody, retains duplicate identities and syncs reorder/deletion back', async () => {
  const a = await buildSource()
  const cloud = { ...a.scan.snapshot, revision: 1 }
  writeSetSyncBase(userKey, cloud)
  await open(path.join(temporary, 'B'))
  const b = await scan()
  shareAssets(a.scan, b)
  await applySetSnapshot(b, cloud, userKey, signal(), () => {})
  const rows = listSetItemsByPlaylist(a.playlist)
  expect(rows.map((r) => r.id)).toEqual(a.rows.map((r) => r.id))
  expect(rows[0].filePath).toContain('__set_custody__')
  expect(rows[0].filePath).toBe(rows[1].filePath)
  expect(await fs.readFile(rows[0].filePath)).toEqual(await fs.readFile(a.audio))
  expect((await loadSetPlaylistSongs(a.playlist)).scanData.map((s) => s.title)).toEqual([
    'Track',
    'Track'
  ])
  const restored = (await loadSetPlaylistSongs(a.playlist)).scanData[0]
  expect(restored.beatGridMap).toBeDefined()
  expect(restored.hotCues).toEqual([{ slot: 0, sec: 5, label: 'Intro' }])
  expect(
    await loadUnifiedDisplayWaveformCacheData(
      path.join(store.databaseDir, 'library', 'SetLibrary', '__set_custody__'),
      rows[0].filePath,
      await fs.stat(rows[0].filePath)
    )
  ).not.toBeNull()
  reorderSetPlaylistItems(a.playlist, [rows[1].id, rows[0].id])
  const changedB = await scan()
  const next = { ...mergeSetSnapshots(cloud, changedB.snapshot, cloud).snapshot, revision: 2 }
  await open(a.root)
  const currentA = await scan()
  shareAssets(changedB, currentA)
  await applySetSnapshot(currentA, next, userKey, signal(), () => {})
  expect(listSetItemsByPlaylist(a.playlist).map((r) => r.id)).toEqual([a.rows[1].id, a.rows[0].id])
  expect(listSetItemsByPlaylist(a.playlist)[0].filePath).toBe(a.audio)
  const beforeDelete = await scan()
  await applySetSnapshot(
    beforeDelete,
    { ...emptySetSnapshot(), revision: 3 },
    userKey,
    signal(),
    () => {}
  )
  expect(listSetItemsByPlaylist(a.playlist)).toEqual([])
  expect(await fs.pathExists(a.audio)).toBe(true)
  expect(readSetSyncBase(userKey).revision).toBe(3)
  await open(path.join(temporary, 'B'))
  const beforeCustodyDelete = await scan()
  const custodyFile = listSetItemsByPlaylist(a.playlist)[0].filePath
  await applySetSnapshot(
    beforeCustodyDelete,
    { ...emptySetSnapshot(), revision: 3 },
    userKey,
    signal(),
    () => {}
  )
  expect(await fs.pathExists(custodyFile)).toBe(false)
  expect(await fs.pathExists(a.audio)).toBe(true)
})

it('rolls back directory moves and metadata together when the database commit fails', async () => {
  const a = await buildSource()
  const target = {
    ...a.scan.snapshot,
    nodes: a.scan.snapshot.nodes.map((n) => ({ ...n, name: 'Renamed' }))
  }
  expect(() =>
    commitSetTree(a.scan, target, () => {
      throw new Error('simulated failure')
    })
  ).toThrow('simulated failure')
  expect(await fs.pathExists(path.join(a.root, 'library', 'SetLibrary', 'Friday'))).toBe(true)
  expect(await fs.pathExists(path.join(a.root, 'library', 'SetLibrary', 'Renamed'))).toBe(false)
  expect(listSetItemsByPlaylist(a.playlist)).toHaveLength(2)
})

it('rejects local edits arriving after download preparation', async () => {
  const a = await buildSource()
  getLibraryDb()!.prepare('UPDATE set_items SET sort_order = sort_order + 1').run()
  await expect(
    applySetSnapshot(a.scan, a.scan.snapshot, userKey, signal(), () => {})
  ).rejects.toThrow('LOCAL_CHANGED')
  expect(listSetItemsByPlaylist(a.playlist).map((r) => r.sortOrder)).toEqual([2, 3])
})

it('recovers an interrupted filesystem operation before a new sync', async () => {
  const a = await buildSource()
  const dir = path.dirname(a.scan.directory)
  const from = path.join(a.root, 'library', 'SetLibrary', 'Friday')
  const to = path.join(dir, 'interrupted')
  await fs.move(from, to)
  await fs.writeJSON(path.join(dir, 'tree-journal.json'), {
    id: randomUUID(),
    actions: [{ kind: 'move', from, to }]
  })
  await recoverSetTreeTransaction()
  expect(await fs.pathExists(from)).toBe(true)
  expect(await fs.pathExists(to)).toBe(false)
})

it('detects audio replaced with the same size and modification time during metadata loading', async () => {
  const a = await buildSource()
  const before = await fs.stat(a.audio)
  vi.spyOn(setListHandlers, 'loadSetPlaylistSongs').mockImplementationOnce(async (...args) => {
    const data = await loadSetPlaylistSongs(...args)
    await fs.writeFile(a.audio, Buffer.alloc(before.size, 1))
    await fs.utimes(a.audio, before.atime, before.mtime)
    return data
  })
  await expect(scanSetLibrary(signal())).rejects.toThrow('SET_SYNC_LOCAL_CHANGED')
})

it('removes only newly created custody audio when apply is cancelled before commit', async () => {
  const a = await buildSource()
  await open(path.join(temporary, 'B'))
  const b = await scan()
  shareAssets(a.scan, b)
  const item = a.scan.snapshot.items[0]
  const custodyFile = path.join(getSetCustodyDirAbs(), 'cloud', item.audio.sha256, item.fileName)
  const cancelledApply = () => {
    const controller = new AbortController()
    return applySetSnapshot(b, a.scan.snapshot, userKey, controller.signal, () =>
      controller.abort()
    )
  }
  await expect(cancelledApply()).rejects.toMatchObject({ name: 'AbortError' })
  expect(await fs.pathExists(custodyFile)).toBe(false)
  expect(listSetItemsByPlaylist(a.playlist)).toHaveLength(0)
  await fs.ensureDir(path.dirname(custodyFile))
  await fs.copyFile(a.audio, custodyFile)
  await expect(cancelledApply()).rejects.toMatchObject({ name: 'AbortError' })
  expect(await fs.readFile(custodyFile)).toEqual(await fs.readFile(a.audio))
})

it('continues a cancelled download instead of rejecting its partial cache file', async () => {
  const payload = Buffer.from('complete verified audio bytes')
  const asset = { sha256: createHash('sha256').update(payload).digest('hex'), size: payload.length }
  const scanDirectory = path.join(temporary, '.set-sync-cache', 'scan-' + randomUUID())
  const destination = path.join(getSetDownloadDirectory(scanDirectory, userKey), asset.sha256)
  await fs.outputFile(destination, payload.subarray(0, 8))
  vi.mocked(downloadBlobFile).mockImplementationOnce(async (params) => {
    expect(params.userKey).toBe(userKey)
    expect(await fs.readFile(params.destPath)).toEqual(payload.subarray(0, 8))
    await fs.appendFile(params.destPath, payload.subarray(8))
  })
  await expect(getSetAsset(asset, scanDirectory, new Map(), userKey, signal())).resolves.toBe(
    destination
  )
  expect(await fs.readFile(destination)).toEqual(payload)
})

it('applies remote Cue edits to the existing relative cache key of a mapped source', async () => {
  const a = await buildSource()
  const original = a.scan.snapshot.items[0]
  const metadata = await fs.readJSON(a.scan.files.get(original.analysis.sha256)!)
  metadata.hotCues = [{ slot: 1, sec: 12, label: 'Remote cue' }]
  metadata.memoryCues = []
  const bytes = Buffer.from(JSON.stringify(metadata))
  const analysis = { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
  const file = path.join(a.scan.directory, analysis.sha256)
  await fs.writeFile(file, bytes)
  a.scan.files.set(analysis.sha256, file)
  const target = {
    ...a.scan.snapshot,
    revision: 1,
    items: a.scan.snapshot.items.map((item) => ({ ...item, analysis }))
  }
  await applySetSnapshot(a.scan, target, userKey, signal(), () => {})
  const restored = (await loadSetPlaylistSongs(a.playlist)).scanData
  expect(restored.every((song) => song.hotCues?.[0]?.label === 'Remote cue')).toBe(true)
  expect(restored.every((song) => song.memoryCues?.length === 0)).toBe(true)
  expect((await loadSongCacheEntry(path.dirname(a.audio), a.audio))?.info.hotCues).toMatchObject([
    { slot: 0, sec: 5 }
  ])
  const cache = getLibraryDb()!
    .prepare<{ file_path: string }>('SELECT file_path FROM song_cache')
    .all()
  expect(cache).toEqual([{ file_path: 'track.mp3' }])
})

it('keeps both directories and resumes the recovery journal after a collision is cleared', async () => {
  const a = await buildSource()
  const dir = path.dirname(a.scan.directory)
  const from = path.join(a.scan.rootPath, 'Friday')
  const to = path.join(dir, 'interrupted')
  const staged = path.join(a.scan.rootPath, 'Staged')
  const file = path.join(dir, 'tree-journal.json')
  const uuid = randomUUID()
  const move = { kind: 'move', from, to }
  await fs.move(from, to)
  await fs.ensureDir(from)
  await fs.writeFile(path.join(from, 'other.txt'), 'keep')
  await fs.ensureDir(staged)
  await fs.writeFile(path.join(staged, '.frkb.uuid'), uuid)
  await fs.writeJSON(file, {
    id: randomUUID(),
    actions: [move, { kind: 'create', dir: staged, uuid }]
  })

  await expect(recoverSetTreeTransaction()).rejects.toThrow('RECOVERY_DIRECTORY_COLLISION')
  expect(await fs.readJSON(file)).toMatchObject({ actions: [move] })
  expect(await fs.pathExists(staged)).toBe(false)
  expect(await fs.readFile(path.join(from, 'other.txt'), 'utf8')).toBe('keep')
  expect(await fs.pathExists(to)).toBe(true)

  await fs.move(from, path.join(a.scan.rootPath, 'External'))
  await recoverSetTreeTransaction()
  expect(await fs.pathExists(file)).toBe(false)
  expect(await fs.pathExists(from)).toBe(true)
  expect(await fs.pathExists(to)).toBe(false)
})

it('keeps the journal when a directory has a different UUID than the recorded creation', async () => {
  const a = await buildSource()
  const file = path.join(path.dirname(a.scan.directory), 'tree-journal.json')
  const dir = path.join(a.scan.rootPath, 'Friday')
  const marker = path.join(dir, '.frkb.uuid')
  const uuid = randomUUID()
  await fs.writeFile(marker, uuid)
  await fs.writeJSON(file, {
    id: randomUUID(),
    actions: [{ kind: 'create', dir, uuid: randomUUID() }]
  })

  await expect(recoverSetTreeTransaction()).rejects.toThrow('RECOVERY_DIRECTORY_COLLISION')
  expect(await fs.readFile(marker, 'utf8')).toBe(uuid)
  expect(await fs.pathExists(file)).toBe(true)
})

it('does not apply prepared data after the sync context changes', async () => {
  const a = await buildSource()
  await open(path.join(temporary, 'B'))
  const b = await scan()
  shareAssets(a.scan, b)
  let contextChanged = false
  await expect(
    applySetSnapshot(
      b,
      a.scan.snapshot,
      userKey,
      signal(),
      () => {
        contextChanged = true
      },
      () => {
        if (contextChanged) throw new Error('SET_SYNC_CONTEXT_CHANGED')
      }
    )
  ).rejects.toThrow('SET_SYNC_CONTEXT_CHANGED')
  expect(listSetItemsByPlaylist(a.playlist)).toEqual([])
  expect(readSetSyncBase(userKey).revision).toBe(0)
})

it('round-trips analysis locks between independent libraries, including duplicate rows and unlocking', async () => {
  const a = await buildSource()
  await changeAnalysisLocks([a.audio], true, async () => {})
  const locked = await scan()
  expect(locked.guard).not.toBe(a.scan.guard)
  expect(locked.snapshot.items.map((row) => row.analysisLocked)).toEqual([true, true])
  expect(locked.snapshot.items[0].analysis).toEqual(a.scan.snapshot.items[0].analysis)

  await open(path.join(temporary, 'B'))
  const b = await scan()
  shareAssets(locked, b)
  await applySetSnapshot(b, locked.snapshot, userKey, signal(), () => {})
  const files = listAnalysisLocks()
  expect(files).toHaveLength(1)
  expect(files[0]).toContain(getSetCustodyDirAbs())
  await changeAnalysisLocks(files, false, async () => {})
  const unlocked = await scan()
  await open(a.root)
  const current = await scan()
  const merged = mergeSetSnapshots(locked.snapshot, current.snapshot, unlocked.snapshot)
  expect(merged.conflicts).toEqual([])
  await applySetSnapshot(current, merged.snapshot, userKey, signal(), () => {})
  expect(listAnalysisLocks()).toEqual([])
})

it('keeps different locks for identically named and byte-identical files on the receiving machine', async () => {
  const a = await buildSource()
  const target = structuredClone(a.scan.snapshot)
  target.items[0].analysisLocked = true
  await open(path.join(temporary, 'B'))
  const b = await scan()
  shareAssets(a.scan, b)
  await applySetSnapshot(b, target, userKey, signal(), () => {})
  expect((await scan()).snapshot.items).toEqual(target.items)
})

it('syncs order blocks across libraries without polluting analysis blobs or song_cache', async () => {
  const a = await buildSource()
  const initialAnalysisSha = a.scan.snapshot.items[0].analysis.sha256
  expect(a.scan.snapshot.items.map((item) => item.blockId)).toEqual([null, null])

  const locked = editSetOrderBlocks(a.playlist, 'lock', [a.rows[0].id, a.rows[1].id])
  expect(locked).toHaveLength(1)
  const blockId = locked![0].id
  const lockedScanA = await scan()
  expect(lockedScanA.guard).not.toBe(a.scan.guard)
  expect(lockedScanA.snapshot.items.map((item) => item.blockId)).toEqual([blockId, blockId])
  // Locking a block must not alter the per-track analysis JSON hash.
  expect(lockedScanA.snapshot.items[0].analysis.sha256).toBe(initialAnalysisSha)
  const analysisPayload = await fs.readJSON(lockedScanA.files.get(initialAnalysisSha)!)
  expect(analysisPayload).not.toHaveProperty('orderBlockId')

  const cloudV1 = { ...lockedScanA.snapshot, revision: 1 }
  writeSetSyncBase(userKey, cloudV1)

  await open(path.join(temporary, 'B'))
  const initialScanB = await scan()
  shareAssets(lockedScanA, initialScanB)
  await applySetSnapshot(initialScanB, cloudV1, userKey, signal(), () => {})
  expect(loadSetOrderBlocks(a.playlist)).toEqual([
    { id: blockId, itemIds: [a.rows[0].id, a.rows[1].id] }
  ])
  expect((await loadSetPlaylistSongs(a.playlist)).scanData.map((s) => s.orderBlockId)).toEqual([
    blockId,
    blockId
  ])
  const cachedInfoRow = getLibraryDb()!
    .prepare<{ info_json: string }>('SELECT info_json FROM song_cache LIMIT 1')
    .get()
  expect(JSON.parse(cachedInfoRow!.info_json)).not.toHaveProperty('orderBlockId')

  // Unlocking on B without changing audio or sort order must propagate cleanly back to A.
  expect(editSetOrderBlocks(a.playlist, 'unlock', [a.rows[0].id, a.rows[1].id])).toEqual([])
  const unlockedScanB = await scan()
  const cloudV2 = {
    ...mergeSetSnapshots(cloudV1, unlockedScanB.snapshot, cloudV1).snapshot,
    revision: 2
  }
  expect(cloudV2.items.map((item) => item.blockId)).toEqual([null, null])

  await open(a.root)
  const currentA = await scan()
  await applySetSnapshot(currentA, cloudV2, userKey, signal(), () => {})
  expect(loadSetOrderBlocks(a.playlist)).toEqual([])
  expect((await loadSetPlaylistSongs(a.playlist)).scanData.map((s) => s.orderBlockId)).toEqual([
    undefined,
    undefined
  ])
})

it('auto-releases busy tracks on manual sync/conflict resolution but defers on automatic sync', async () => {
  const a = await buildSource()
  await open(path.join(temporary, 'B'))
  const b = await scan()
  shareAssets(a.scan, b)
  const cloudTrackPath = path.join(
    getSetCustodyDirAbs(),
    'cloud',
    a.scan.snapshot.items[0].audio.sha256,
    a.scan.snapshot.items[0].fileName
  )

  busyTrackState.busyPaths.clear()
  busyTrackState.releaseMock.mockClear()
  busyTrackState.busyPaths.add(cloudTrackPath)
  await expect(
    applySetSnapshot(b, a.scan.snapshot, userKey, signal(), () => {}, undefined, {
      releaseBusyTracks: false
    })
  ).rejects.toThrow('SET_SYNC_BUSY_TRACK')
  expect(busyTrackState.releaseMock).not.toHaveBeenCalled()

  busyTrackState.busyPaths.add(cloudTrackPath)
  await applySetSnapshot(b, a.scan.snapshot, userKey, signal(), () => {}, undefined, {
    releaseBusyTracks: true
  })
  expect(busyTrackState.releaseMock).toHaveBeenCalled()
  expect(listSetItemsByPlaylist(a.playlist)).toHaveLength(a.scan.snapshot.items.length)
  busyTrackState.busyPaths.clear()
})
