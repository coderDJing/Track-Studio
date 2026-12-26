// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/PlayerSettingsPage.spec.ts
import { createSSRApp, h, reactive, ref } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import type { ISettingConfig } from 'src/types/globals'
import { setLocale } from '@renderer/i18n'
import { DEFAULT_PLAYBACK_SEEK } from '@shared/playbackSeek'
import { settingDialogContextKey } from './context'
import { usePlaybackSeekSetting } from './usePlaybackSeekSetting'
import { searchSettings } from './useSettingsSearch'
import PlayerSettingsPage from './PlayerSettingsPage.vue'

vi.mock('./useAudioOutputDevices', () => ({ useAudioOutputDevices: () => ({}) }))

afterEach(() => setLocale('zh-CN'))

const renderPage = (setting: Partial<ISettingConfig>) =>
  renderToString(
    createSSRApp({
      provide: () => ({
        [settingDialogContextKey]: {
          runtime: {
            setting: {
              autoPlayNextSong: true,
              hiddenPlayControlArea: false,
              enablePlaybackRange: false,
              ...setting
            }
          },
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

it('shows positive seek amounts with localized independent unit controls', async () => {
  const setting = { ...DEFAULT_PLAYBACK_SEEK, fastForwardUnit: 'bars' } as const
  const html = await renderPage(setting)
  expect(html).toMatch(/id="setting-input-fastForward"[^>]*value="8"[^>]*max="64"/)
  expect(html).toMatch(/id="setting-input-fastBackward"[^>]*value="5"/)
  expect(html).toContain('aria-label="快进单位"')
  expect(html).toContain('aria-label="快退单位"')
  expect(html).toContain('>小节<')
  expect(html).toContain('>秒<')
  const context = { setting: { ...setting } as ISettingConfig, isDevOrPrerelease: false }
  expect(searchSettings('快进时长', context)).toContain('fastForwardTime')
  expect(searchSettings('快退时长', context)).toContain('fastBackwardTime')
  for (const query of ['小节', 'beat jump', 'bars']) {
    expect(searchSettings(query, context)).toEqual(
      expect.arrayContaining(['fastForwardTime', 'fastBackwardTime'])
    )
  }
  setLocale('en-US')
  expect(await renderPage(setting)).toMatch(/>bars</i)
  expect(searchSettings('forward time', context)).toContain('fastForwardTime')
  expect(searchSettings('rewind time', context)).toContain('fastBackwardTime')
})

it('edits positive steps, preserves signed seconds and remembers each unit in each direction', () => {
  const runtime = reactive({ setting: { ...DEFAULT_PLAYBACK_SEEK } })
  const save = vi.fn()
  const forward = usePlaybackSeekSetting(runtime, save, 1)
  const backward = usePlaybackSeekSetting(runtime, save, -1)
  expect([forward.amount, backward.amount]).toEqual([10, 5])
  backward.amount = 7
  backward.selectUnit('bars')
  expect(runtime.setting.fastBackwardTime).toBe(-7)
  expect(backward.amount).toBe(4)
  expect(forward.step).toEqual({ unit: 'seconds', value: 10 })
  backward.amount = 16
  backward.commit()
  backward.selectUnit('seconds')
  expect(backward.amount).toBe(7)
  backward.selectUnit('bars')
  expect(backward.amount).toBe(16)
  expect(save).toHaveBeenLastCalledWith('fastBackwardTime')
  forward.selectUnit('bars')
  expect(forward.amount).toBe(8)
  forward.amount = 128
  forward.commit()
  expect(forward.amount).toBe(64)
  expect(save).toHaveBeenLastCalledWith('fastForwardTime')
  save.mockClear()
  forward.amount = ''
  forward.commit()
  forward.commit()
  expect(forward.amount).toBe(64)
  expect(save).not.toHaveBeenCalled()
  forward.amount = 0
  forward.commit()
  expect(forward.amount).toBe(1)
  forward.selectUnit('seconds')
  expect(forward.amount).toBe(10)
})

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
