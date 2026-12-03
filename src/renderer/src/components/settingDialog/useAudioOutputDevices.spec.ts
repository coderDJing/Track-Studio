// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/useAudioOutputDevices.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { useAudioOutputDevices } from './useAudioOutputDevices'

const hooks = vi.hoisted(() => ({ unmount: vi.fn() }))
vi.mock('vue', async (load) => ({
  ...(await load<typeof import('vue')>()),
  onMounted: vi.fn(),
  onUnmounted: hooks.unmount
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const pending: Array<(devices: object[]) => void> = []
  const enumerateDevices = () => new Promise<object[]>((resolve) => pending.push(resolve))
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices } })
  const runtime = { setting: { language: 'zhCN' as const, audioOutputDeviceId: 'usb' } }
  const persist = vi.fn()
  const form = useAudioOutputDevices(runtime, persist)
  return { pending, runtime, persist, form }
}

it('preserves the chosen device when an older scan finishes after a newer one', async () => {
  const { pending, runtime, persist, form } = setup()
  const older = form.refreshAudioOutputDevices()
  const newer = form.refreshAudioOutputDevices()
  pending[1]([{ deviceId: 'usb', kind: 'audiooutput', label: 'USB' }])
  await newer
  pending[0]([])
  await older
  expect(form.audioOutputDevices.value).toEqual([{ deviceId: 'usb', label: 'USB' }])
  expect(runtime.setting.audioOutputDeviceId).toBe('usb')
  expect(form.audioOutputError.value).toBeNull()
  expect(persist).not.toHaveBeenCalled()
})

it('ignores a scan that finishes after leaving the settings page', async () => {
  const { pending, runtime, persist, form } = setup()
  const scan = form.refreshAudioOutputDevices()
  hooks.unmount.mock.lastCall?.[0]()
  pending[0]([])
  await scan
  expect(runtime.setting.audioOutputDeviceId).toBe('usb')
  expect(persist).not.toHaveBeenCalled()
})
