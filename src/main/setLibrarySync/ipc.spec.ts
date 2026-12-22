// Run: pnpm exec vitest run src/main/setLibrarySync/ipc.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
import { registerSetLibrarySyncIpc } from './ipc'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  key: vi.fn(),
  enabled: vi.fn(),
  write: vi.fn(),
  enqueue: vi.fn(),
  cancel: vi.fn(),
  clear: vi.fn()
}))
vi.mock('electron', () => ({
  app: { whenReady: async () => undefined },
  ipcMain: { handle: mocks.handle }
}))
vi.mock('./engine', () => ({
  startSetLibrarySync: vi.fn(),
  enqueueSetLibrarySync: mocks.enqueue,
  cancelSetLibrarySync: mocks.cancel,
  clearSetLibrarySyncConflicts: mocks.clear
}))
vi.mock('./state', () => ({
  isSetLibrarySyncEnabled: mocks.enabled,
  setSetLibrarySyncEnabled: mocks.write
}))
vi.mock('./api', () => ({ setSyncUserKey: mocks.key }))

beforeEach(() => {
  vi.clearAllMocks()
  registerSetLibrarySyncIpc()
})
const change = (enabled: unknown) =>
  mocks.handle.mock.calls.find(([name]) => name === 'setLibrarySync/setEnabled')![1]({}, enabled)

it('returns the saved state and actionable error without writes or exceptions for a missing key', () => {
  mocks.enabled.mockReturnValue(false)
  mocks.key.mockReturnValue('')
  expect(change(true)).toEqual({ enabled: false, error: 'SET_SYNC_USER_KEY_REQUIRED' })
  expect(mocks.write).not.toHaveBeenCalled()
  expect(mocks.enqueue).not.toHaveBeenCalled()
  expect(() => change('true')).toThrow('SET_SYNC_INVALID_ENABLED')
})

it('allows enabling after saving a key and disabling without a key', () => {
  mocks.key.mockReturnValue('saved')
  expect(change(true)).toEqual({ enabled: true })
  expect(mocks.write).toHaveBeenCalledWith(true)
  expect(mocks.enqueue).toHaveBeenCalledTimes(1)
  mocks.key.mockReturnValue('')
  expect(change(false)).toEqual({ enabled: false })
  expect(mocks.write).toHaveBeenLastCalledWith(false)
  expect(mocks.cancel).toHaveBeenCalledOnce()
  expect(mocks.clear).toHaveBeenCalledOnce()
})
