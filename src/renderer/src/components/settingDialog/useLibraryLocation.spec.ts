// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/useLibraryLocation.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { useLibraryLocation } from './useLibraryLocation'

const confirm = vi.hoisted(() => vi.fn(async () => 'confirm'))
vi.mock('@renderer/components/confirmDialog', () => ({ default: confirm }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function setup() {
  const runtime = { setting: { databaseUrl: '/current' }, isProgressing: false }
  const persist = vi.fn(async () => {})
  const invoke = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const close = vi.fn()
  return { runtime, persist, invoke, close, form: useLibraryLocation(runtime, persist, close) }
}

it('waits for the save, opens selection once, and closes only after acceptance', async () => {
  const { form, persist, invoke, close } = setup()
  let release!: () => void
  persist.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  const pending = form.reSelectLibrary()
  await form.reSelectLibrary()
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(invoke).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  release()
  await pending
  expect(invoke).toHaveBeenCalledExactlyOnceWith('reSelectLibrary')
  expect(close).toHaveBeenCalledOnce()
})

it('retains settings on save failure or relocation and permits retry', async () => {
  const { form, persist, invoke, close } = setup()
  persist.mockRejectedValueOnce(new Error('disk full'))
  await form.reSelectLibrary()
  expect(invoke).not.toHaveBeenCalled()
  expect(form.reselectError.value).toBe('database.reselectSaveFailed')
  invoke.mockResolvedValueOnce({ ok: false })
  await form.reSelectLibrary()
  expect(close).not.toHaveBeenCalled()
  expect(form.reselectError.value).toBe('database.reselectRelocating')
  await form.reSelectLibrary()
  expect(close).toHaveBeenCalledOnce()
  expect(form.reselectError.value).toBe('')
})
