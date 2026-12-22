// Run: pnpm exec vitest run src/main/librarySettingsDb.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
import {
  LIBRARY_SETTING_META_KEYS,
  saveLibrarySettingsFromConfig,
  syncLibrarySettingsFromDb
} from './librarySettingsDb'

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  error: vi.fn()
}))
vi.mock('./libraryDb', () => ({
  getLibraryDb: () => ({}),
  initLibraryDb: () => ({}),
  getMetaValue: mocks.read,
  setMetaValue: mocks.write
}))
vi.mock('./log', () => ({ log: { error: mocks.error } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('./settingsPersistence', () => ({ persistSettingConfig: vi.fn() }))
vi.mock('./store', () => ({
  default: {
    databaseDir: 'library',
    settingConfig: { cloudSyncUserKey: 'local-fixture', audioExt: ['mp3'] }
  }
}))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.read.mockReturnValue(null)
})

it('distinguishes a failed key read from a missing value while still filling other fields', async () => {
  mocks.read.mockImplementation((_db, key) => {
    if (key === LIBRARY_SETTING_META_KEYS.cloudSyncUserKey)
      throw Object.assign(new Error('SQL read failed'), { code: 'SQLITE_IOERR' })
    return null
  })
  await syncLibrarySettingsFromDb()
  expect(mocks.write.mock.calls.map((call) => call[1])).not.toContain(
    LIBRARY_SETTING_META_KEYS.cloudSyncUserKey
  )
  expect(mocks.write.mock.calls.map((call) => call[1])).toContain(
    LIBRARY_SETTING_META_KEYS.audioExt
  )
  expect(mocks.error).toHaveBeenCalledWith(
    '[library-settings:read:cloudSyncUserKey]',
    expect.stringContaining('SQLITE_IOERR')
  )
  expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('local-fixture')
})

it('still initializes a genuinely missing key', async () => {
  await syncLibrarySettingsFromDb()
  expect(mocks.write).toHaveBeenCalledWith(
    expect.anything(),
    LIBRARY_SETTING_META_KEYS.cloudSyncUserKey,
    JSON.stringify('local-fixture')
  )
  expect(mocks.error).not.toHaveBeenCalled()
})

it('records an unexpected write error without serializing settings', async () => {
  mocks.write.mockImplementationOnce(() => {
    throw new Error('SQLITE_READONLY')
  })
  await saveLibrarySettingsFromConfig()
  expect(mocks.error).toHaveBeenCalledWith(
    '[library-settings:write]',
    expect.stringContaining('SQLITE_READONLY')
  )
  expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('local-fixture')
})
