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
  const runtime = { setting: { audioOutputDeviceId: 'usb' } }
  const form = useAudioOutputDevices(runtime)
  return { pending, runtime, form }
}

it('preserves the chosen device when an older scan finishes after a newer one', async () => {
  const { pending, runtime, form } = setup()
  const older = form.refreshAudioOutputDevices()
  const newer = form.refreshAudioOutputDevices()
  pending[1]([{ deviceId: 'usb', kind: 'audiooutput', label: 'USB' }])
  await newer
  pending[0]([])
  await older
  expect(form.audioOutputDevices.value).toEqual([{ deviceId: 'usb', label: 'USB' }])
  expect(runtime.setting.audioOutputDeviceId).toBe('usb')
  expect(form.audioOutputError.value).toBeNull()
})

it('ignores a scan that finishes after leaving the settings page', async () => {
  const { pending, runtime, form } = setup()
  const scan = form.refreshAudioOutputDevices()
  hooks.unmount.mock.lastCall?.[0]()
  pending[0]([])
  await scan
  expect(runtime.setting.audioOutputDeviceId).toBe('usb')
  expect(form.audioOutputDevices.value).toEqual([])
})

it('retains a disconnected preference and reselects its real label when it returns', async () => {
  const { pending, runtime, form } = setup()
  const unplugged = form.refreshAudioOutputDevices()
  pending[0]([{ kind: 'audiooutput', deviceId: 'default', label: 'System' }])
  await unplugged
  expect(form.audioOutputError.value).toBe('player.audioOutputDeviceUnavailable')
  expect(form.audioOutputSelectOptions.value).toContainEqual({
    label: 'player.audioOutputUnavailableOption',
    value: 'usb',
    disabled: true
  })
  expect(runtime.setting.audioOutputDeviceId).toBe('usb')
  const reconnected = form.refreshAudioOutputDevices()
  pending[1]([
    { kind: 'audiooutput', deviceId: 'usb', label: 'USB' },
    { kind: 'audiooutput', deviceId: 'usb', label: '' },
    { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' }
  ])
  await reconnected
  expect(form.audioOutputError.value).toBeNull()
  expect(form.audioOutputDevices.value).toEqual([{ deviceId: 'usb', label: 'USB' }])
  expect(form.selectedAudioOutputId.value).toBe('usb')
  form.handleAudioOutputChange('')
  expect(runtime.setting.audioOutputDeviceId).toBe('')
})

it('retains the saved device when enumeration is unavailable', async () => {
  vi.stubGlobal('navigator', {})
  const runtime = { setting: { audioOutputDeviceId: 'usb' } }
  const form = useAudioOutputDevices(runtime)
  await form.refreshAudioOutputDevices()
  expect(form.audioOutputError.value).toBe('player.audioOutputNotSupported')
  expect(form.selectedAudioOutputId.value).toBe('usb')
})
