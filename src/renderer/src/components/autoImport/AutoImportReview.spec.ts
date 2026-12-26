// pnpm exec vitest run src/renderer/src/components/autoImport/
import { createSSRApp, h } from 'vue'
import { renderToString, type SSRContext } from '@vue/server-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyAutoImportState } from '@shared/autoImport'
import { setLocale } from '@renderer/i18n'
import { useAutoImport } from '@renderer/composables/useAutoImport'
import AutoImportHost from './AutoImportHost.vue'

vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({ libraryTree: { uuid: 'library' }, openConfirmDialogCount: 0 })
}))
vi.mock('@renderer/utils/utils', () => ({ default: {} }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
const { state, loaded, openReview, reviewing, error } = useAutoImport()
beforeEach(() => {
  const data = emptyAutoImportState()
  data.config.enabled = true
  data.config.folder = 'C:\\Music'
  data.playlistName = 'House'
  data.status = 'watching'
  data.pending = Array.from({ length: 41 }, (_, index) => ({
    path: 'C:\\Music\\Set\\track' + index + '.mp3',
    id: String(index),
    size: 3 * 1024 * 1024,
    reason: index === 0 ? 'failed' : index === 1 ? 'existing' : 'new',
    duplicate: index === 2
  }))
  state.value = data
  loaded.value = true
})
afterEach(() => {
  setLocale('zh-CN')
  reviewing.value = false
  loaded.value = false
  error.value = undefined
  state.value = emptyAutoImportState()
})
async function render(theme: string) {
  const ctx: SSRContext = {}
  await renderToString(
    createSSRApp({ render: () => h('div', { class: theme }, [h(AutoImportHost)]) }),
    ctx
  )
  return ctx.teleports?.body || ''
}

it.each(['theme-light', 'theme-dark'])(
  'renders an actionable notice and a paged selection in %s',
  async (theme) => {
    const notice = await render(theme)
    expect(notice).toContain('待处理曲目（41）')
    expect(notice).toContain('1 首疑似重复')
    expect(notice).toContain('导入本批')
    expect(notice).not.toContain(' title="')
    openReview()
    const modal = await render(theme)
    expect(modal).toContain('目标歌单 · 筛选库 / House')
    expect(modal).toContain('全选 · 已选 41 首')
    expect(modal).toContain('track39.mp3')
    expect(modal).not.toContain('track40.mp3')
    expect(modal).toContain('已有文件')
    expect(modal).toContain('待重试')
    expect(modal).toContain('疑似重复')
    expect(modal).toContain('下一页')
    expect(modal).not.toContain(' title="')
    expect(modal).not.toContain('autoImport.')
    setLocale('en-US')
    error.value = 'stale'
    const en = await render(theme)
    expect(en).toContain('Import selected (41)')
    expect(en).toContain('The tracks or playlist have changed')
    expect(en).not.toContain('autoImport.')
  }
)

it('offers a rescan instead of a batch action for a missing playlist and stays quiet when disabled', async () => {
  state.value = { ...state.value, status: 'missing-playlist' }
  const notice = await render('theme-light')
  expect(notice).toContain('目标歌单不可用')
  expect(notice).toContain('重新检查')
  expect(notice).not.toContain('导入本批')
  state.value = emptyAutoImportState()
  expect(await render('theme-light')).not.toContain('watch-notice')
})
