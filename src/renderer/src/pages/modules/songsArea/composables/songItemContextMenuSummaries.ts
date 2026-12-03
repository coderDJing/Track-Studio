import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'

/**
 * 回收站删除 / 还原操作的结果汇总弹窗。
 * 从 useSongItemContextMenu 抽出：仅依赖 confirm / t，对外按需弹出汇总提示。
 */

export const showDeleteSummaryIfNeeded = async (
  summary: {
    total?: number
    success?: number
    failed?: number
    error?: string
  },
  options?: {
    restoredFailed?: boolean
  }
) => {
  const total = Number(summary?.total || 0)
  const success = Number(summary?.success || 0)
  const failed = Number(summary?.failed || 0)
  if (total <= 1 && failed === 0 && !summary.error) return
  const content: string[] = []
  content.push(t('recycleBin.deleteSummarySuccess', { count: success }))
  if (failed > 0) {
    content.push(t('recycleBin.deleteSummaryFailed', { count: failed }))
    if (options?.restoredFailed) {
      content.push(t('recycleBin.deleteSummaryRestoredFailed', { count: failed }))
    }
  }
  if (summary.error) content.push(summary.error)
  await confirm({
    title: t('recycleBin.deleteSummaryTitle'),
    content,
    confirmShow: false
  })
}
