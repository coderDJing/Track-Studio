// pnpm exec vitest run src/main/ipc/autoImportHandlers.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { AutoImportFile, AutoImportResponse } from '../../shared/autoImport'
import { emptyAutoImportState } from '../../shared/autoImport'
import type { createAutoImportController } from '../services/autoImport/controller'
import { fileId } from '../services/autoImport/history'
import { registerAutoImportHandlers } from './autoImportHandlers'

type Handle = (event: { sender: unknown }, request: unknown) => Promise<AutoImportResponse>
const mock = vi.hoisted(() => ({
  handle: vi.fn<(_name: string, _handler: Handle) => void>(),
  create: vi.fn<typeof createAutoImportController>(),
  store: { databaseDir: '', settingConfig: { audioExt: ['.mp3'], fingerprintMode: 'file' } },
  busy: vi.fn(),
  getList: vi.fn(),
  analyze: vi.fn(),
  send: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: mock.handle } }))
vi.mock('../url', () => ({ default: { userDataDir: 'test' } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../store', () => ({ default: mock.store }))
vi.mock('../fingerprintStore', () => ({ default: { getFingerprintListForMode: mock.getList } }))
vi.mock('../utils', () => ({ getSongsAnalyseResult: mock.analyze }))
vi.mock('../services/libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('../services/libraryMerge/operationActivity', () => ({ isImportSongsBusy: mock.busy }))
vi.mock('../services/autoImport/controller', () => ({ createAutoImportController: mock.create }))
vi.mock('../window/mainWindow/autoImportTarget', () => ({ resolveAutoImportPlaylist: vi.fn() }))

const sender = { send: mock.send, isDestroyed: () => false }
const window = { webContents: sender, isDestroyed: () => false } as unknown as BrowserWindow
const getHandler = () => mock.handle.mock.calls[0][1]
const request = { action: 'state' }
const close = vi.fn()
const state = emptyAutoImportState()
beforeEach(() => {
  vi.clearAllMocks()
  mock.store.databaseDir = 'C:/library'
  mock.create.mockImplementation(() => ({ close, request: async () => ({ state }) }))
  mock.busy.mockReturnValue(false)
})

it('rejects unknown senders, unrecognized commands and requests without a library', async () => {
  registerAutoImportHandlers(vi.fn(), () => window)
  expect(mock.handle).toHaveBeenCalledExactlyOnceWith('auto-import:request', expect.any(Function))
  const handle = getHandler()
  expect((await handle({ sender: {} }, request)).error).toBe('stale')
  expect((await handle({ sender }, { action: 'copy', path: 'other' })).error).toBe('stale')
  mock.store.databaseDir = ''
  expect((await handle({ sender }, request)).error).toBe('stale')
  expect(mock.create).not.toHaveBeenCalled()
})

it('scopes updates and lifetime to the main window and current library', async () => {
  const stop = registerAutoImportHandlers(vi.fn(), () => window)
  const handle = getHandler()
  await handle({ sender }, request)
  await handle({ sender }, request)
  expect(mock.create).toHaveBeenCalledOnce()
  const first = mock.create.mock.calls[0][0]
  expect(first.active()).toBe(true)
  first.notify(state)
  expect(mock.send).toHaveBeenCalledExactlyOnceWith('auto-import:changed', state)
  mock.store.databaseDir = 'C:/second'
  expect(first.active()).toBe(false)
  await handle({ sender }, request)
  expect(close).toHaveBeenCalledOnce()
  const second = mock.create.mock.calls[1][0]
  expect(second.active()).toBe(true)
  stop()
  expect(second.active()).toBe(false)
  expect(close).toHaveBeenCalledTimes(2)
})

it('previews known and within-batch matches, skips invalid results and respects an active import', async () => {
  registerAutoImportHandlers(vi.fn(), () => window)
  await getHandler()({ sender }, request)
  const { check } = mock.create.mock.calls[0][0]
  const files: AutoImportFile[] = ['known', 'first', 'again', 'broken', 'changed'].map((name) => ({
    path: 'C:/Downloads/' + name + '.mp3',
    size: 100,
    mtimeMs: 4,
    revision: name
  }))
  mock.getList.mockResolvedValue(['known'])
  for (const hash of ['known', 'audio', 'audio', 'error']) {
    mock.analyze.mockResolvedValueOnce({ songsAnalyseResult: [{ sha256_Hash: hash }] })
  }
  const validate = async (file: AutoImportFile) => file.revision !== 'changed'
  expect(await check(files, () => true, validate)).toEqual(
    new Set([fileId(files[0]), fileId(files[2])])
  )
  expect(mock.getList).toHaveBeenCalledWith('file')
  expect(mock.analyze).toHaveBeenCalledTimes(4)
  expect(files[1].fingerprint).toEqual({ mode: 'file', hash: 'audio' })
  expect(files[3].fingerprint).toBeUndefined()
  mock.busy.mockReturnValue(true)
  expect(await check(files, () => true, validate)).toEqual(new Set())
  expect(mock.getList).toHaveBeenCalledOnce()
})
