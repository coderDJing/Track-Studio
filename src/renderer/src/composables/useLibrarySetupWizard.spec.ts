// Run: pnpm exec vitest run src/renderer/src/composables/useLibrarySetupWizard.spec.ts
import { ref } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { useLibrarySetupWizard } from './useLibrarySetupWizard'

const f = vi.hoisted(() => ({
  invoke: vi.fn(),
  confirm: vi.fn(),
  apply: vi.fn(),
  runtime: { setting: { platform: 'darwin', databaseUrl: '/old' }, librarySetupMode: 'reselect' }
}))
vi.mock('vue', async (load) => ({
  ...(await load<typeof import('vue')>()),
  onMounted: vi.fn(),
  onUnmounted: vi.fn()
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: f.confirm }))
vi.mock('@renderer/components/choiceDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => f.runtime }))
vi.mock('@renderer/utils/librarySetupRuntime', () => ({ applyLibrarySetupState: f.apply }))
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: f.invoke } } })
})

it('allows a fresh folder selection after a picker failure', async () => {
  const form = useLibrarySetupWizard(ref(''))
  f.invoke
    .mockRejectedValueOnce(new Error('picker unavailable'))
    .mockResolvedValueOnce(['/music'])
    .mockResolvedValueOnce(null)
  await form.clickChooseDir()
  expect(f.confirm).toHaveBeenCalledOnce()
  expect(form.submitting.value).toBe(false)
  await form.clickChooseDir()
  expect(form.folderPathVal.value).toBe('/music')
})

it('holds one action across selection and directory inspection', async () => {
  const form = useLibrarySetupWizard(ref(''))
  let finish!: (value: null) => void
  f.invoke.mockResolvedValueOnce(['/music']).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  form.goCreate()
  const pending = form.clickChooseDir()
  await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledTimes(2))
  await form.clickChooseExistingDb()
  await form.cancelOrExit()
  form.goBack()
  expect(form.step.value).toBe('create-path')
  expect(f.invoke).toHaveBeenCalledTimes(2)
  finish(null)
  await pending
  expect(form.submitting.value).toBe(false)
})

it('does not initialize a directory if its contents could not be checked', async () => {
  const form = useLibrarySetupWizard(ref(''))
  form.folderPathVal.value = '/music'
  form.fingerprintModeModel.value = 'pcm'
  f.invoke.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('permission denied'))
  await Promise.all([form.submitCreate(), form.submitCreate()])
  expect(f.invoke.mock.calls.map((args) => args[0])).toEqual([
    'find-db-root-upwards',
    'probe-database-dir'
  ])
  expect(f.runtime.setting.databaseUrl).toBe('/old')
  expect(f.confirm).toHaveBeenCalledOnce()
})

it('keeps the wizard state when the main process declines cancellation', async () => {
  const form = useLibrarySetupWizard(ref(''))
  f.invoke.mockResolvedValueOnce({ ok: false })
  await form.cancelOrExit()
  expect(f.apply).not.toHaveBeenCalled()
})

it('leaves the active path unchanged when the selected library requires a newer app', async () => {
  const form = useLibrarySetupWizard(ref(''))
  f.invoke
    .mockResolvedValueOnce({ rootDir: '/newer' })
    .mockResolvedValueOnce({ status: 'schema-too-new' })
  await form.clickChooseExistingDb()
  expect(f.invoke.mock.calls.map((args) => args[0])).toEqual([
    'select-existing-database-file',
    'library-setup:init'
  ])
  expect(f.runtime.setting.databaseUrl).toBe('/old')
})
