// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/useRecentSettings.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { useRecentSettings } from './useRecentSettings'

afterEach(() => vi.unstubAllGlobals())

it('keeps valid unique history across dialog instances and leaves the visible limit to the page', () => {
  const stored = [
    'unknown',
    'themeMode',
    'themeMode',
    'accentColor',
    'language',
    'audioOutputDeviceId',
    'waveformMode',
    'fastBackwardTime'
  ]
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(stored), setItem })
  const first = useRecentSettings()
  const reopened = useRecentSettings()
  first.rememberRecentSetting('fastForwardTime')
  expect(reopened.recentSettingIds.value).toEqual([
    'fastForwardTime',
    'themeMode',
    'accentColor',
    'language',
    'audioOutputDeviceId',
    'waveformMode',
    'fastBackwardTime'
  ])
  expect(setItem).toHaveBeenCalledWith(
    'frkb_settings_recent_v1',
    JSON.stringify(reopened.recentSettingIds.value)
  )
})
