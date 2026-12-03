// Run: pnpm exec vitest run src/main/ipc/librarySetupHandlers.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
import { clearLibrarySetup, getLibrarySetupState } from '../librarySetupState'
import { initializeLibraryAtPath } from '../services/initializeLibrary'
import { registerLibrarySetupHandlers } from './librarySetupHandlers'

const f = vi.hoisted(() => ({
  handlers: new Map<string, () => unknown>(),
  relocate: vi.fn(() => false),
  persist: vi.fn(async (_layout: unknown) => {}),
  maximized: vi.fn(() => false),
  stop: vi.fn(),
  sync: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: () => unknown) => f.handlers.set(name, handler) }
}))
vi.mock('../store', () => ({ default: { layoutConfig: {} } }))
vi.mock('../window/mainWindow', () => ({
  default: {
    instance: {
      isDestroyed: () => false,
      getNormalBounds: () => ({ width: 900, height: 600 }),
      isMaximized: f.maximized,
      webContents: { send: vi.fn() }
    }
  }
}))
vi.mock('../services/initializeLibrary', () => ({ initializeLibraryAtPath: vi.fn() }))
vi.mock('../services/libraryRelocate', () => ({
  isLibraryRelocateActive: f.relocate,
  hasLibraryRelocateJournalSync: () => false
}))
vi.mock('../layoutConfig', () => ({
  mergeLayoutConfig: (_base: unknown, patch: unknown) => patch,
  persistLayoutConfig: f.persist
}))
vi.mock('../curatedLibrarySync/liveSync', () => ({
  stopCuratedLibraryLiveSync: f.stop,
  syncCuratedLibraryLiveSync: f.sync
}))
vi.mock('../curatedLibrarySync/engine', () => ({ cancelCuratedLibrarySync: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  clearLibrarySetup()
  registerLibrarySetupHandlers()
})

it('resumes the current library subscription on cancellation', async () => {
  expect(await f.handlers.get('reSelectLibrary')!()).toEqual({ ok: true })
  expect(getLibrarySetupState().active).toBe(true)
  expect(f.stop).toHaveBeenCalledOnce()
  expect(f.handlers.get('library-setup:cancel')!()).toMatchObject({ ok: true })
  expect(f.sync).toHaveBeenCalledOnce()
  expect(getLibrarySetupState().active).toBe(false)
})

it('does not interrupt sync when setup cannot start', async () => {
  f.relocate.mockReturnValueOnce(true)
  expect(await f.handlers.get('reSelectLibrary')!()).toEqual({ ok: false })
  f.persist.mockRejectedValueOnce(new Error('disk full'))
  await expect(f.handlers.get('reSelectLibrary')!()).rejects.toThrow('disk full')
  expect(f.stop).not.toHaveBeenCalled()
  expect(getLibrarySetupState().active).toBe(false)
})

it('does not cancel or start a second switch during library initialization', async () => {
  await f.handlers.get('reSelectLibrary')!()
  let finish!: () => void
  vi.mocked(initializeLibraryAtPath).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ status: 'canceled' })
      })
  )
  const init = f.handlers.get('library-setup:init')!
  const first = init()
  expect(await init()).toEqual({ status: 'canceled' })
  expect(f.handlers.get('library-setup:cancel')!()).toEqual({ ok: false })
  expect(initializeLibraryAtPath).toHaveBeenCalledTimes(1)
  finish()
  await first
  expect(f.handlers.get('library-setup:cancel')!()).toMatchObject({ ok: true })
})

it('saves the restored window dimensions when starting setup from a maximized window', async () => {
  f.maximized.mockReturnValueOnce(true)
  await f.handlers.get('reSelectLibrary')!()
  expect(f.persist).toHaveBeenCalledWith({
    isMaxMainWin: true,
    mainWindowWidth: 900,
    mainWindowHeight: 600
  })
})
