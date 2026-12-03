// Run: pnpm exec vitest run src/main/ipc/exportHandlers.spec.ts
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FolderExportSummary } from '../../shared/folderExport'
import { registerExportHandlers } from './exportHandlers'
import { copyTrackForFolderExport } from '../services/folderExportTargets'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<FolderExportSummary>>(),
  store: { databaseDir: '', settingConfig: { audioExt: ['.mp3'] } },
  send: vi.fn(),
  decision: vi.fn(),
  moveToRecycleBin: vi.fn(),
  protect: vi.fn(),
  findSetItems: vi.fn(),
  removeSetItems: vi.fn(),
  compact: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: never) => state.handlers.set(channel, handler) }
}))
vi.mock('../utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils')>()),
  waitForUserDecision: state.decision
}))
vi.mock('../store', () => ({ default: state.store }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../window/mainWindow', () => ({
  default: {
    instance: {
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: state.send }
    }
  }
}))
vi.mock('../services/folderExportTargets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/folderExportTargets')>()
  return { ...actual, copyTrackForFolderExport: vi.fn(actual.copyTrackForFolderExport) }
})
vi.mock('../fingerprintStore', () => ({}))
vi.mock('../recycleBinDb', () => ({}))
vi.mock('../recycleBinService', () => ({
  moveFileToRecycleBin: state.moveToRecycleBin,
  normalizeRendererPlaylistPath: (value: string) => value
}))
vi.mock('../services/cacheMaintenance', () => ({}))
vi.mock('../mixtapeDb', () => ({}))
vi.mock('../setListDb', () => ({
  findSetItemsByFilePath: state.findSetItems,
  removeSetItemsByIds: state.removeSetItems
}))
vi.mock('../services/playlistTrackNumbers', () => ({
  compactSongListTrackNumbersByFilePaths: state.compact
}))
vi.mock('../curatedArtistLibrary', () => ({}))
vi.mock('../curatedLibrarySync/identityDb', () => ({}))
vi.mock('../services/trackVersions', () => ({}))
vi.mock('../services/globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('../services/keyAnalysisQueue', () => ({}))
vi.mock('../services/playlistViewSnapshotService', () => ({
  invalidatePlaylistViewSnapshotsByPaths: vi.fn()
}))
vi.mock('../services/playlistAddedAt', () => ({}))
vi.mock('../cloudSyncScheduler', () => ({ scheduleCuratedLibrarySyncIfUnderCurated: vi.fn() }))
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../libraryTreeDb', () => ({}))
vi.mock('../coreLibraries', () => ({ CORE_KEYS: [] }))
vi.mock('../netease/tree', () => ({}))
vi.mock('./setListHandlers', () => ({ protectSetReferencedFilesForDeletion: state.protect }))

let root: string
let destination: string

beforeEach(async () => {
  vi.clearAllMocks()
  root = await mkdtemp(path.join(tmpdir(), 'frkb-folder-export-'))
  state.store.databaseDir = root
  destination = path.join(root, 'exports')
  await mkdir(destination)
  state.findSetItems.mockReturnValue([])
  state.removeSetItems.mockImplementation((ids: string[]) => ids.length)
  state.protect.mockResolvedValue({ protectedFiles: [] })
  state.moveToRecycleBin.mockImplementation(async (source: string) => {
    await rm(source)
    return { status: 'moved' }
  })
  registerExportHandlers()
})

afterEach(() => rm(root, { recursive: true, force: true }))

async function track(folder: string, name: string, contents: string) {
  const dir = path.join(root, folder)
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await writeFile(file, contents)
  return file
}

const exportTracks = (tracks: { filePath: string; setItemId?: string }[], remove = false) =>
  state.handlers.get('exportSongsToDir')!(null, destination, remove, tracks)

const exportPlaylist = (relative: string, remove = false) =>
  state.handlers.get('exportSongListToDir')!(null, destination, remove, relative)

it('preserves every colliding track and the file already in the destination', async () => {
  const existing = await track('exports', 'mix.mp3', 'original')
  const music = await Promise.all(
    Array.from({ length: 20 }, (_, index) => track(`source-${index}`, 'mix.mp3', `copy-${index}`))
  )
  const result = await exportTracks(music.map((filePath) => ({ filePath })))
  expect(result).toMatchObject({ total: 20, failed: 0, skipped: 0 })
  expect(new Set(result.exportedPaths).size).toBe(20)
  expect(await readFile(existing, 'utf8')).toBe('original')
  await Promise.all(
    result.exportedPaths.map(async (file, index) =>
      expect(await readFile(file, 'utf8')).toBe(`copy-${index}`)
    )
  )
})

it('distinguishes an empty playlist from a scan failure and leaves the destination untouched', async () => {
  await mkdir(path.join(root, 'library', 'empty'), { recursive: true })
  expect(await exportPlaylist('library/empty')).toMatchObject({ total: 0, exportedPaths: [] })
  await expect(exportPlaylist('library/missing')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readdir(destination)).toEqual([])
  expect(state.send).not.toHaveBeenCalled()
})

it('preserves a dotted playlist name when the destination already has that folder', async () => {
  await track('library/A.1', 'mix.mp3', 'source')
  await mkdir(path.join(destination, 'A.1'))
  const result = await exportPlaylist('library/A.1')
  expect(result.exportedPaths).toEqual([path.join(destination, 'A.1(1)', 'mix.mp3')])
})

it('reports successful copies even when removal fails and only reports sources actually removed', async () => {
  const kept = await track('library/Dance', 'kept.mp3', 'keep source')
  const removed = await track('library/Dance', 'removed.mp3', 'remove source')
  state.moveToRecycleBin.mockImplementation(async (source: string) => {
    if (source === kept) return { status: 'failed', error: 'recycle bin unavailable' }
    await rm(source)
    return { status: 'moved' }
  })
  const summary = await exportPlaylist('library/Dance', true)
  expect(summary).toMatchObject({
    total: 2,
    failed: 1,
    removedPaths: [removed],
    errorMessages: ['recycle bin unavailable']
  })
  expect(summary.exportedPaths.map((file) => path.basename(file)).sort()).toEqual([
    'kept.mp3',
    'removed.mp3'
  ])
  expect(await readFile(kept, 'utf8')).toBe('keep source')
  expect(state.compact).toHaveBeenCalledExactlyOnceWith([removed])
})

it('keeps a shared SET source available to its other references', async () => {
  const filePath = await track('library/SET', 'shared.mp3', 'shared source')
  state.findSetItems.mockReturnValue([{ id: 'exported' }, { id: 'other' }])
  state.protect.mockResolvedValue({ protectedFiles: [{ success: true, movedTo: filePath }] })
  const summary = await exportTracks([{ filePath, setItemId: 'exported' }], true)
  expect(summary).toMatchObject({ failed: 0, removedPaths: [], removedSetItemIds: ['exported'] })
  expect(state.protect).toHaveBeenCalledExactlyOnceWith([filePath])
  expect(state.moveToRecycleBin).not.toHaveBeenCalled()
  expect(state.removeSetItems).toHaveBeenCalledExactlyOnceWith(['exported'])
  expect(await readFile(filePath, 'utf8')).toBe('shared source')
})

it('blocks a duplicate export while disk-full cancellation is pending and reports skipped work', async () => {
  const full = Object.assign(new Error('disk full'), { code: 'ENOSPC' })
  vi.mocked(copyTrackForFolderExport).mockRejectedValue(full)
  let cancel!: (choice: 'cancel') => void
  state.decision.mockReturnValue(
    new Promise<'cancel'>((resolve) => {
      cancel = resolve
    })
  )
  const tracks = Array.from({ length: 20 }, (_, i) => ({
    filePath: path.join(root, 'source', `mix-${i}.mp3`)
  }))
  const batch = exportTracks(tracks)
  try {
    await vi.waitFor(() => expect(state.decision).toHaveBeenCalledTimes(1))
    await expect(exportTracks(tracks)).rejects.toThrow('already running')
  } finally {
    cancel('cancel')
    vi.mocked(copyTrackForFolderExport).mockRestore()
  }
  const result = await batch
  expect(result).toMatchObject({ total: 20, skipped: 4, failed: 16, cancelled: true })
  expect(state.send).toHaveBeenLastCalledWith(
    'progressSet',
    expect.objectContaining({ now: 20, total: 20 })
  )
})
