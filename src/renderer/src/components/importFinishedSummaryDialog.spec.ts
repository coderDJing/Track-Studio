// Run: pnpm exec vitest run src/renderer/src/components/importFinishedSummaryDialog.spec.ts
import { renderToString } from '@vue/server-renderer'
import { createSSRApp, defineComponent, h } from 'vue'
import { expect, it, vi } from 'vitest'
import ImportFinishedSummaryDialog from './importFinishedSummaryDialog.vue'
import type { ImportSummary } from './importFinishedSummaryDialog'
import zh from '../i18n/locales/zh-CN/import.json'

vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, args?: { count: number }) =>
    (zh.import[key.slice(7) as keyof typeof zh.import] || key).replace(
      '{count}',
      String(args?.count)
    )
}))
vi.mock('./SummaryDialogFrame.vue', () => ({
  default: defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h('section', slots.default?.())
  })
}))

const summary: ImportSummary = {
  startAt: '',
  endAt: '',
  durationMs: 100,
  scannedCount: 3,
  analyzeFailedCount: 0,
  importedToPlaylistCount: 1,
  duplicatesRemovedCount: 0,
  fingerprintAddedCount: 0,
  fingerprintAlreadyExistingCount: 0,
  fingerprintTotalBefore: 0,
  fingerprintTotalAfter: 0,
  isComparisonSongFingerprint: false,
  isPushSongFingerprintLibrary: false
}
it.each(['theme-light', 'theme-dark'])(
  'renders transfer issues only when present in %s',
  async (theme) => {
    const render = (data: ImportSummary) =>
      renderToString(
        createSSRApp({
          render: () =>
            h('main', { class: theme }, [h(ImportFinishedSummaryDialog, { summary: data })])
        })
      )
    expect(await render(summary)).not.toContain('未导入的文件')
    const partial = await render({
      ...summary,
      transferFailedCount: 1,
      transferSkippedCount: 1,
      transferFailures: [{ path: '/music/test.mp3', reason: 'EACCES' }]
    })
    for (const text of ['复制或移动失败：1 首', '取消后跳过：1 首', '/music/test.mp3', 'EACCES']) {
      expect(partial).toContain(text)
    }
  }
)
