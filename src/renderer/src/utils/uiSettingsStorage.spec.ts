// Run: pnpm exec vitest run src/renderer/src/utils/uiSettingsStorage.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import type { ISettingConfig } from 'src/types/globals'
import { DEFAULT_PLAYBACK_SEEK, resolvePlaybackSeekStep } from '@shared/playbackSeek'
import { initUiSettings, watchUiSettings } from './uiSettingsStorage'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('remembers the next-track scope independently of speed range and keeps both out of main config', async () => {
  const storage = new Map([['frkb_ui_settings_v1', JSON.stringify({ nextTrackSpeedRange: 3 })]])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
  const setting = reactive({} as ISettingConfig)
  initUiSettings(setting)
  expect(setting.nextTrackScope).toBeUndefined()
  const scope = effectScope()
  try {
    scope.run(() => watchUiSettings(setting))
    for (const choice of ['curated', 'current'] as const) {
      setting.nextTrackScope = choice
      await nextTick()
      const restored = {} as ISettingConfig
      const { cleanedSetting } = initUiSettings(restored)
      expect(restored.nextTrackScope).toBe(choice)
      expect(restored.nextTrackSpeedRange).toBe(3)
      expect(cleanedSetting).not.toHaveProperty('nextTrackScope')
      expect(cleanedSetting).not.toHaveProperty('nextTrackSpeedRange')
    }
  } finally {
    scope.stop()
  }
})

it.each(['all', true, null, 1])('ignores invalid next-track scope %j', (nextTrackScope) => {
  vi.stubGlobal('localStorage', {
    getItem: () => JSON.stringify({ nextTrackScope }),
    setItem: vi.fn()
  })
  const setting = { nextTrackScope: 'current' } as ISettingConfig
  initUiSettings(setting)
  expect(setting.nextTrackScope).toBe('current')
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

it('keeps legacy seconds and independent bar steps when switching units and restarting', async () => {
  const storage = new Map([
    [
      'frkb_ui_settings_v1',
      JSON.stringify({
        fastForwardTime: 14,
        fastBackwardTime: -9
      })
    ]
  ])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
  const setting = reactive({ ...DEFAULT_PLAYBACK_SEEK } as ISettingConfig)
  initUiSettings(setting)
  expect(resolvePlaybackSeekStep(setting, 1)).toEqual({ unit: 'seconds', value: 14 })
  expect(resolvePlaybackSeekStep(setting, -1)).toEqual({ unit: 'seconds', value: 9 })
  const scope = effectScope()
  try {
    scope.run(() => watchUiSettings(setting))
    setting.fastForwardUnit = 'bars'
    setting.fastForwardBars = 16
    setting.fastBackwardUnit = 'bars'
    setting.fastBackwardBars = 2
    await nextTick()
    setting.fastBackwardUnit = 'seconds'
    await nextTick()
    const restored = { ...DEFAULT_PLAYBACK_SEEK } as ISettingConfig
    const { cleanedSetting } = initUiSettings(restored)
    expect(resolvePlaybackSeekStep(restored, 1)).toEqual({ unit: 'bars', value: 16 })
    expect(resolvePlaybackSeekStep(restored, -1)).toEqual({ unit: 'seconds', value: 9 })
    expect(restored.fastBackwardBars).toBe(2)
    expect(restored.fastForwardTime).toBe(14)
    for (const key of Object.keys(DEFAULT_PLAYBACK_SEEK)) {
      expect(cleanedSetting).not.toHaveProperty(key)
    }
  } finally {
    scope.stop()
  }
})

it('rejects unknown units and clamps stored bar counts to a positive whole number', () => {
  vi.stubGlobal('localStorage', {
    getItem: () =>
      JSON.stringify({
        fastForwardUnit: 'beats',
        fastBackwardUnit: 'bars',
        fastForwardBars: 900,
        fastBackwardBars: -2
      }),
    setItem: vi.fn()
  })
  const setting = { ...DEFAULT_PLAYBACK_SEEK } as ISettingConfig
  initUiSettings(setting)
  expect(setting.fastForwardBars).toBe(64)
  expect(resolvePlaybackSeekStep(setting, 1)).toEqual({ unit: 'seconds', value: 10 })
  expect(resolvePlaybackSeekStep(setting, -1)).toEqual({ unit: 'bars', value: 1 })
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
