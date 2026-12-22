// Run: pnpm exec vitest run src/main/services/initializeLibrary.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import fsExtra from 'fs-extra'
import { initializeLibraryAtPath } from './initializeLibrary'
import url, { setUserDataDir } from '../url'
import store from '../store'
import { persistSettingConfig } from '../settingsPersistence'
import { closeLibraryDb, getLibraryDbPath } from '../libraryDb'
import * as schemaV40Migration from '../librarySchemaV40Migration'
import databaseSchemaMigrationWindow from '../window/databaseSchemaMigrationWindow'
import { dialog } from 'electron'
import FingerprintStore from '../fingerprintStore'

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.3.0',
    getPath: () => os.tmpdir(),
    quit: vi.fn(),
    isReady: () => true
  },
  dialog: { showMessageBox: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { on: vi.fn() }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null, createWindow: vi.fn() } }))
vi.mock('../window/databaseSchemaMigrationWindow', () => ({
  default: { close: vi.fn(), hasFailedMigration: vi.fn(() => false) }
}))
vi.mock('../libraryTreeWatcher', () => ({
  startLibraryTreeWatcher: vi.fn(),
  stopLibraryTreeWatcher: vi.fn()
}))
vi.mock('../services/keyAnalysisQueue', () => ({ startKeyAnalysisBackground: vi.fn() }))
vi.mock('../services/whatsNew', () => ({ maybeShowWhatsNew: async () => {} }))
vi.mock('../services/globalSongSearch', () => ({ default: { warmup: async () => {} } }))
vi.mock('../curatedLibrarySync/liveSync', () => ({
  stopCuratedLibraryLiveSync: vi.fn(),
  syncCuratedLibraryLiveSync: vi.fn()
}))
vi.mock('../curatedLibrarySync/engine', () => ({ cancelCuratedLibrarySync: async () => {} }))
vi.mock('../cloudSyncScheduler', () => ({ restartCloudSyncScheduler: vi.fn() }))

const original = { ...store }
const userDir = url.userDataDir
let root: string
let target: string
beforeEach(async () => {
  vi.clearAllMocks()
  root = await mkdtemp(path.join(os.tmpdir(), 'frkb-switch-'))
  setUserDataDir(root)
  const previous = path.join(root, 'previous')
  target = path.join(root, 'candidate')
  store.databaseDir = previous
  store.settingConfig = { ...original.settingConfig, databaseUrl: previous, fingerprintMode: 'pcm' }
  await persistSettingConfig()
  const fingerprints = path.join(target, 'songFingerprint')
  await mkdir(fingerprints, { recursive: true })
  await writeFile(path.join(fingerprints, 'songFingerprint.json'), '["candidate-only"]')
})
afterEach(async () => {
  vi.restoreAllMocks()
  closeLibraryDb()
  Object.assign(store, original)
  setUserDataDir(userDir)
  await rm(root, { recursive: true, force: true })
})

it.each([false, true])(
  'commits the new startup library only after migration approval (%s)',
  async (accept) => {
    const disk = async () => JSON.parse(await readFile(url.settingConfigFileUrl, 'utf8'))
    const previous = store.databaseDir
    vi.mocked(dialog.showMessageBox).mockImplementationOnce(async () => {
      expect(await disk()).toMatchObject({ databaseUrl: previous, fingerprintMode: 'pcm' })
      expect(store.settingConfig.databaseUrl).toBe(previous)
      return { response: accept ? 0 : 1, checkboxChecked: false }
    })
    const result = await initializeLibraryAtPath(target, {
      createSamples: false,
      fingerprintMode: 'file'
    })
    expect(result.status).toBe(accept ? 'ok' : 'canceled')
    const expected = {
      databaseUrl: accept ? target : previous,
      fingerprintMode: accept ? 'file' : 'pcm'
    }
    expect(await disk()).toMatchObject(expected)
    expect(store.settingConfig).toMatchObject(expected)
    expect(store.databaseDir).toBe(expected.databaseUrl)
  }
)

it('restores the active root and leaves the startup config intact on a late failure', async () => {
  const previous = store.databaseDir
  const saved = await readFile(url.settingConfigFileUrl, 'utf8')
  vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false })
  const load = vi
    .spyOn(FingerprintStore, 'loadList')
    .mockRejectedValueOnce(new Error('load interrupted'))
  try {
    await expect(initializeLibraryAtPath(target, { fingerprintMode: 'file' })).rejects.toThrow(
      'load interrupted'
    )
    expect(store.databaseDir).toBe(previous)
    expect(store.settingConfig.databaseUrl).toBe(previous)
    expect(await readFile(url.settingConfigFileUrl, 'utf8')).toBe(saved)
    expect(databaseSchemaMigrationWindow.close).toHaveBeenCalledOnce()
  } finally {
    load.mockRestore()
  }
})

it('stops the reset and surfaces a locked directory instead of removing the remaining files', async () => {
  const previous = store.databaseDir
  const locked = Object.assign(new Error('Library directory in use'), { code: 'EBUSY' })
  const remove = vi.spyOn(fsExtra, 'remove').mockRejectedValueOnce(locked)
  await expect(initializeLibraryAtPath(target, { reset: true })).rejects.toBe(locked)
  expect(remove).toHaveBeenCalledExactlyOnceWith(path.join(target, 'library'))
  expect(await readFile(path.join(target, 'songFingerprint', 'songFingerprint.json'), 'utf8')).toBe(
    '["candidate-only"]'
  )
  expect(store.databaseDir).toBe(previous)
})

it('surfaces a migration failure when no progress window is showing it', async () => {
  const Database = require('better-sqlite3') as typeof import('better-sqlite3')
  const database = new Database(getLibraryDbPath(target))
  database.pragma('user_version = 39')
  database.close()
  const migration = vi
    .spyOn(schemaV40Migration, 'migrateLibrarySchemaV39ToV40')
    .mockRejectedValueOnce(new Error('migration interrupted'))
  const previous = store.databaseDir
  await expect(initializeLibraryAtPath(target)).rejects.toThrow('migration interrupted')
  expect(migration).toHaveBeenCalledOnce()
  expect(databaseSchemaMigrationWindow.close).toHaveBeenCalledOnce()
  expect(store.databaseDir).toBe(previous)
})
