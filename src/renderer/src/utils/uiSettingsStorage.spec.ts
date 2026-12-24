// Run: pnpm exec vitest run src/renderer/src/utils/uiSettingsStorage.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import type { ISettingConfig } from 'src/types/globals'
import { initUiSettings } from './uiSettingsStorage'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('reports a failed write once and only migrates after the retry succeeds', () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const setItem = vi.fn((): void => {
    throw new DOMException('quota', 'QuotaExceededError')
  })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem })
  const setting = { audioOutputDeviceId: 'private-device' } as ISettingConfig
  for (let i = 0; i < 2; i++) expect(initUiSettings(setting).needsCleanup).toBe(false)
  expect(report).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenCalledWith(
    '[ui-settings:write]',
    expect.stringContaining('QuotaExceededError')
  )
  expect(JSON.stringify(report.mock.calls)).not.toContain('private-device')
  expect(setItem).not.toHaveBeenCalledWith('frkb_ui_settings_migrated_v1', '1')
  setItem.mockReset().mockImplementation(() => undefined)
  expect(initUiSettings(setting).needsCleanup).toBe(true)
  expect(setItem).toHaveBeenCalledWith('frkb_ui_settings_migrated_v1', '1')
})

it('leaves storage untouched when it cannot be read', () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('read failed')
    },
    setItem
  })
  expect(initUiSettings({} as ISettingConfig).needsCleanup).toBe(false)
  expect(report).toHaveBeenCalledWith('[ui-settings:read]', expect.stringContaining('read failed'))
  expect(setItem).not.toHaveBeenCalled()
})
