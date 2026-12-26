// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/PlayerSettingsPage.spec.ts
import { createSSRApp, h, ref } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import type { ISettingConfig } from 'src/types/globals'
import { setLocale } from '@renderer/i18n'
import { settingDialogContextKey } from './context'
import { searchSettings } from './useSettingsSearch'
import PlayerSettingsPage from './PlayerSettingsPage.vue'

vi.mock('./useAudioOutputDevices', () => ({ useAudioOutputDevices: () => ({}) }))

afterEach(() => setLocale('zh-CN'))

const renderPage = (setting: Partial<ISettingConfig>) =>
  renderToString(
    createSSRApp({
      provide: () => ({
        [settingDialogContextKey]: {
          runtime: { setting },
          highlightedSettingId: ref(''),
          registerBeforeLeaveGuard: vi.fn(),
          setSetting: vi.fn()
        }
      }),
      render: () => h(PlayerSettingsPage)
    })
  )

const sectionMode = { enablePlaybackRange: true, playbackRangeMode: 'section' } as const
const id = 'playbackRangeSectionPreRollBars'

it('only shows and indexes the start position when section playback is enabled', async () => {
  for (const setting of [
    { ...sectionMode, enablePlaybackRange: false },
    { ...sectionMode, playbackRangeMode: 'custom' },
    sectionMode
  ] as const) {
    const html = await renderPage(setting)
    const context = { setting: setting as ISettingConfig, isDevOrPrerelease: false }
    const visible = setting === sectionMode
    expect(html.includes(`data-setting-id="${id}"`)).toBe(visible)
    expect(searchSettings('提前播放', context).includes(id)).toBe(visible)
    expect(searchSettings('pre-roll', context).includes(id)).toBe(visible)
  }
})

it('shows the section start by default and localizes the selected number of bars', async () => {
  expect(await renderPage(sectionMode)).toContain('段落起点')
  expect(await renderPage({ ...sectionMode, [id]: 2 })).toContain('提前 2 小节')
  setLocale('en-US')
  expect(await renderPage({ ...sectionMode, [id]: 1 })).toContain('1 bar earlier')
  expect(await renderPage({ ...sectionMode, [id]: 8 })).toContain('8 bars earlier')
})
