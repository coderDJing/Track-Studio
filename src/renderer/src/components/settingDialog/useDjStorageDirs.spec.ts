// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/useDjStorageDirs.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { useDjStorageDirs } from './useDjStorageDirs'
import {
  ensureRekordboxDesktopStorageDirConfigured,
  ensureExternalTrackStorageDirConfigured
} from '../../utils/rekordboxTrackStorage'

const fixture = vi.hoisted(() => ({
  setting: { seratoTrackStorageDir: '', rekordboxDesktopTrackStorageDir: '' },
  pick: vi.fn()
}))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => fixture }))
vi.mock('@renderer/components/rekordboxDesktopStorageDirDialog', () => ({ default: fixture.pick }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
afterEach(() => {
  vi.unstubAllGlobals()
  fixture.pick.mockReset()
  fixture.setting.seratoTrackStorageDir = ''
  fixture.setting.rekordboxDesktopTrackStorageDir = ''
})

it('starts at the saved directory and keeps it through a failed save, cancellation and retry', async () => {
  const runtime = { setting: { seratoTrackStorageDir: '/old' } }
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(['/new'])
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(['/new'])
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const persist = vi
    .fn()
    .mockRejectedValueOnce(new Error('disk full'))
    .mockImplementationOnce((_id, changes) => Object.assign(runtime.setting, changes))
  const form = useDjStorageDirs(runtime, persist)
  await Promise.all([
    form.chooseDirectory('seratoTrackStorageDir'),
    form.chooseDirectory('seratoTrackStorageDir')
  ])
  expect(invoke).toHaveBeenCalledExactlyOnceWith('select-folder', false, '/old')
  expect(runtime.setting.seratoTrackStorageDir).toBe('/old')
  expect(form.errors.seratoTrackStorageDir).toBe('settings.djDirectorySaveFailed')
  await form.chooseDirectory('seratoTrackStorageDir')
  expect(persist).toHaveBeenCalledTimes(1)
  await form.chooseDirectory('seratoTrackStorageDir')
  expect(runtime.setting.seratoTrackStorageDir).toBe('/new')
  expect(form.errors.seratoTrackStorageDir).toBeUndefined()
})

it.each(['serato', 'rekordbox'] as const)(
  'does not reuse a rejected first-time %s directory',
  async (kind) => {
    fixture.pick.mockResolvedValue('/new')
    const invoke = vi.fn().mockResolvedValueOnce({ blocked: true }).mockResolvedValueOnce(undefined)
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    const ensure =
      kind === 'serato'
        ? () => ensureExternalTrackStorageDirConfigured('serato')
        : ensureRekordboxDesktopStorageDirConfigured
    await expect(ensure()).rejects.toThrow('settings.djDirectorySaveFailed')
    await expect(ensure()).resolves.toBe('/new')
    await expect(ensure()).resolves.toBe('/new')
    expect(fixture.pick).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenCalledTimes(2)
  }
)
