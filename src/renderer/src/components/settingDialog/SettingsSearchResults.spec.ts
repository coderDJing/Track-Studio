// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/SettingsSearchResults.spec.ts
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { expect, it, vi } from 'vitest'
import { settingDialogContextKey } from './context'
import SettingsSearchResults from './SettingsSearchResults.vue'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

it('renders interleaved categories in search rank order and identifies both cache providers', async () => {
  const app = createSSRApp({
    provide: () => ({ [settingDialogContextKey]: { navigateToSetting: vi.fn() } }),
    render: () =>
      h(SettingsSearchResults, {
        query: 'cache',
        resultIds: ['neteaseCache', 'recentDialogSelectedSongListMaxCount', 'qqMusicCache']
      })
  })
  const html = await renderToString(app)
  expect(
    [...html.matchAll(/class="settings-jump-item__meta"[^>]*>([^<]*)</g)].map((match) => match[1])
  ).toEqual(['settings.groups.netease', 'settings.nav.general', 'qqMusic.name'])
})
