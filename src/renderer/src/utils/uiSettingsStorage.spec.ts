// Run: pnpm exec vitest run src/renderer/src/utils/uiSettingsStorage.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import type { ISettingConfig } from 'src/types/globals'
import { initUiSettings, watchUiSettings } from './uiSettingsStorage'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the selected section pre-roll across restarts without writing it to the main config', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
  const setting = reactive({ playbackRangeSectionPreRollBars: 0 } as ISettingConfig)
  const scope = effectScope()
  try {
    scope.run(() => watchUiSettings(setting))
    for (const bars of [1, 2, 4, 8, 0] as const) {
      setting.playbackRangeSectionPreRollBars = bars
      await nextTick()
      const restored = {} as ISettingConfig
      const { cleanedSetting } = initUiSettings(restored)
      expect(restored.playbackRangeSectionPreRollBars).toBe(bars)
      expect(cleanedSetting).not.toHaveProperty('playbackRangeSectionPreRollBars')
    }
  } finally {
    scope.stop()
  }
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
