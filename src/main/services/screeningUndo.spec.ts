// Run: pnpm exec vitest run src/main/services/screeningUndo.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registerExportHandlers } from '../ipc/exportHandlers'
import { registerLibraryMaintenanceHandlers } from '../ipc/libraryMaintenanceHandlers'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import { findLibraryNodeByPath, insertLibraryNode, syncLibraryTreeFromDisk } from '../libraryTreeDb'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../libraryCacheDb'
import { listRecycleBinRecords, upsertRecycleBinRecord } from '../recycleBinDb'
import { appendSetItems, listSetItemsByPlaylist } from '../setListDb'
import store from '../store'
import { buildLiteSongInfo } from './songInfoLite'
import { listPlaylistImports, recordPlaylistImport } from './playlistImportBatches'
import { waitForPlaylistTrackNumberWrites } from './playlistTrackNumbers'
import type { ScreeningUndoResult } from '../../shared/screeningUndo'

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    getPath: () => os.tmpdir(),
    isReady: () => true,
    whenReady: () => Promise.resolve()
  },
  ipcMain: { handle: (name: string, handler: never) => handlers.set(name, handler), on: vi.fn() },
  BrowserWindow: class {
    static getAllWindows() {
      return []
    }
  },
  screen: {},
  shell: {},
  dialog: {},
  nativeImage: {},
  Notification: class {}
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../window/mixtapeWindow', () => ({ isMixtapeWindowOpenByPlaylistId: () => false }))
vi.mock('../cloudSyncScheduler', () => ({ scheduleCuratedLibrarySyncIfUnderCurated: vi.fn() }))
vi.mock('../curatedArtistLibrary', () => ({
  rememberCuratedArtistsForAddedTracks: vi.fn(async () => {})
}))
vi.mock('./globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('./libraryMerge/runtime', async () => ({
  ...(await import('./libraryMerge/mutationGate')),
  assertLibraryMergeMutationAllowed: vi.fn()
}))
vi.mock('./songCacheReadWorker', async () => {
  const { readSongCacheRows, readSongCacheTrackFieldRows } =
    await import('../libraryCacheDb/songCacheRead')
  return {
    readSongCacheOffMainThread: readSongCacheRows,
    readSongCacheTrackFieldsOffMainThread: readSongCacheTrackFieldRows
  }
})
vi.mock('./recycleBinCacheTransferQueue', async () => {
  const { transferTrackDerivedCaches } = await import('./trackCacheTransfer')
  let pending: Promise<void> | undefined
  return {
    enqueueRecycleBinCacheTransfer: (...args: Parameters<typeof transferTrackDerivedCaches>) => {
      pending = transferTrackDerivedCaches(...args)
      return pending
    },
    waitForRecycleBinCacheTransfers: () => pending
  }
})

const previousRoot = store.databaseDir
const previousExt = store.settingConfig.audioExt
const filter = 'library/FilterLibrary/Inbox'
const curated = 'library/CuratedLibrary/Peak'
let root: string
let source: string
let directory: string
let playlistUuid: string
beforeEach(async () => {
  handlers.clear()
  registerExportHandlers()
  registerLibraryMaintenanceHandlers()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-undo-track-'))
  store.databaseDir = root
  store.settingConfig.audioExt = ['.mp3']
  directory = path.join(root, filter)
  source = path.join(directory, 'mix.mp3')
  await fs.mkdir(directory, { recursive: true })
  await fs.mkdir(path.join(root, curated), { recursive: true })
  await fs.mkdir(path.join(root, 'library', 'SetLibrary'), { recursive: true })
  await fs.writeFile(source, 'audio')
  await fs.writeFile(path.join(directory, 'other.mp3'), 'another')
  await fs.writeFile(path.join(root, curated, 'mix.mp3'), 'do not replace')
  if (!initLibraryDb(root)) throw new Error('test database did not open')
  await syncLibraryTreeFromDisk(root)
  playlistUuid = findLibraryNodeByPath(filter)!.uuid
  recordPlaylistImport(directory, [source], 123456)
  const { size, mtimeMs } = await fs.stat(source)
  await upsertSongCacheEntry(directory, source, {
    size,
    mtimeMs,
    info: {
      ...buildLiteSongInfo(source),
      playlistTrackNumber: 2,
      addedAtMs: 123456,
      hotCues: [{ slot: 0, sec: 12 }]
    }
  })
})
afterEach(async () => {
  await waitForPlaylistTrackNumberWrites(directory)
  closeLibraryDb()
  store.databaseDir = previousRoot
  store.settingConfig.audioExt = previousExt
  await fs.rm(root, { recursive: true, force: true })
})

async function collect(filePath = source) {
  const result = (await handlers.get('moveSongsToDir')!({}, [filePath], curated, {
    returnSummary: true,
    captureScreeningUndo: true
  })) as { screeningUndoToken: string; movedEntries: Array<{ targetPath: string }> }
  expect(result.screeningUndoToken).toBeTruthy()
  return { token: result.screeningUndoToken, moved: result.movedEntries[0].targetPath }
}

async function recycle() {
  const result = (await handlers.get('delSongsAwaitable')!(
    {},
    {
      filePaths: [source],
      songListPath: filter,
      captureScreeningUndo: true
    }
  )) as { screeningUndoToken: string }
  expect(result).toMatchObject({ success: 1, screeningUndoToken: expect.any(String) })
  return result.screeningUndoToken
}

const undo = (token: string) =>
  handlers.get('screening:undo')!({}, token) as Promise<ScreeningUndoResult>
async function expectRestored(token: string, moved: string) {
  expect(await undo(token)).toEqual({
    ok: true,
    filePath: source,
    removedPath: moved,
    playlistTrackNumber: 2
  })
  await expect(fs.stat(moved)).rejects.toHaveProperty('code', 'ENOENT')
  expect(await fs.readFile(source, 'utf8')).toBe('audio')
  expect(await loadSongCacheEntry(directory, source)).toMatchObject({
    info: {
      playlistTrackNumber: 2,
      addedAtMs: 123456,
      hotCues: [{ slot: 0, sec: 12 }]
    }
  })
  expect(listPlaylistImports(directory, playlistUuid)[0].filePaths).toEqual([source])
  expect(await undo(token)).toEqual({ ok: false, reason: 'expired' })
}

it('moves the exact renamed curated file back once and restores playlist metadata', async () => {
  const { token, moved } = await collect()
  expect(path.basename(moved)).toBe('mix(1).mp3')
  expect(await undo('invalid')).toEqual({ ok: false, reason: 'expired' })
  await expectRestored(token, moved)
  expect(await fs.readFile(path.join(root, curated, 'mix.mp3'), 'utf8')).toBe('do not replace')
})

it('undoes one ordinary recycle and removes only its record', async () => {
  const token = await recycle()
  const [record] = listRecycleBinRecords()
  await expectRestored(token, path.join(root, 'library', record.filePath))
  expect(listRecycleBinRecords()).toEqual([])
})

it('restores a SET-protected track from custody with its references intact', async () => {
  const parentUuid = findLibraryNodeByPath('library/SetLibrary')!.uuid
  await fs.mkdir(path.join(root, 'library', 'SetLibrary', 'set-a'))
  insertLibraryNode({ uuid: 'set-a', parentUuid, dirName: 'set-a', nodeType: 'setList' })
  appendSetItems('set-a', [{ filePath: source, originPlaylistUuid: playlistUuid }])
  expect(listSetItemsByPlaylist('set-a')[0].filePath).toBe(source)
  const token = await recycle()
  expect(listRecycleBinRecords()).toEqual([])
  const moved = listSetItemsByPlaylist('set-a')[0].filePath
  expect(moved).toContain('__set_custody__')
  await expectRestored(token, moved)
  expect(listSetItemsByPlaylist('set-a')[0].filePath).toBe(source)
})

it('only the latest successful capture can be undone', async () => {
  const first = await collect()
  const second = await collect(path.join(directory, 'other.mp3'))
  expect(await undo(first.token)).toEqual({ ok: false, reason: 'expired' })
  expect(await undo(second.token)).toMatchObject({ ok: true })
  expect(await fs.readFile(first.moved, 'utf8')).toBe('audio')
})

it.each(['conflict', 'source-marker', 'destination-marker', 'changed'])(
  'refuses a %s without overwriting either file',
  async (reason) => {
    const { token, moved } = await collect()
    if (reason === 'conflict') await fs.writeFile(source, 'new song')
    if (reason === 'source-marker' || reason === 'destination-marker') {
      const folder = reason === 'source-marker' ? directory : path.dirname(moved)
      // Windows 的标识文件是隐藏文件，使用 r+ 就地更改已有标识。
      await fs.writeFile(path.join(folder, '.frkb.uuid'), '00000000-0000-4000-8000-000000000000', {
        flag: 'r+'
      })
    }
    if (reason === 'changed') await fs.writeFile(moved, 'another file')
    expect(await undo(token)).toEqual({ ok: false, reason: 'changed' })
    expect(await fs.readFile(moved, 'utf8')).toBe(reason === 'changed' ? 'another file' : 'audio')
    if (reason === 'conflict') expect(await fs.readFile(source, 'utf8')).toBe('new song')
  }
)

it('does not undo a newer recycle record at the same path', async () => {
  const token = await recycle()
  const [record] = listRecycleBinRecords()
  upsertRecycleBinRecord({ ...record, deletedAtMs: record.deletedAtMs + 1 })
  expect(await undo(token)).toEqual({ ok: false, reason: 'changed' })
  expect(listRecycleBinRecords()).toHaveLength(1)
})

it.each(['collect', 'recycle'])('restores nested file and batch after %s', async (action) => {
  const sibling = source
  const cached = (await loadSongCacheEntry(directory, sibling))!
  source = path.join(directory, 'Disc 1', 'mix.mp3')
  await fs.mkdir(path.dirname(source))
  await fs.copyFile(sibling, source)
  recordPlaylistImport(directory, [source], 123457)
  const { size, mtimeMs } = await fs.stat(source)
  await upsertSongCacheEntry(directory, source, {
    size,
    mtimeMs,
    info: { ...cached.info, filePath: source }
  })
  if (action === 'collect') {
    const { token, moved } = await collect()
    await expectRestored(token, moved)
  } else {
    const token = await recycle()
    await expectRestored(token, path.join(root, 'library', listRecycleBinRecords()[0].filePath))
  }
  expect(listPlaylistImports(directory, playlistUuid)[1].filePaths).toEqual([sibling])
})
