import confirm from '@renderer/components/confirmDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSongCartStore } from '@renderer/stores/songCart'
import { t } from '@renderer/utils/translate'
import { extractSongCartDraftsFromDrop } from './songCartDragIn'
import {
  evaluateSongCartDrop,
  isSongCartDrag,
  performSongCartDrop,
  reportSongCartTarget
} from './songCartDragOut'
import { executeSongTransfers, type SongTransferRequest } from './songTransferExecutor'
import { resolveSongTransfer } from './songTransferRules'

const confirmDeleteCount = async (count: number) => {
  const res = await confirm({
    title: t('songCart.deleteConfirmTitle'),
    confirmText: t('common.delete'),
    content: [t('songCart.deleteConfirmBody', { count })],
    confirmOnEnter: false
  })
  return res === 'confirm'
}

const canPlainDragDelete = (event: DragEvent) => {
  const runtime = useRuntimeStore()
  if (runtime.songDragCartOnly || runtime.songDragMode === 'external') return false
  if (runtime.dragItemData || runtime.dragTableHeader) return false
  if (!event.dataTransfer?.types?.includes('application/x-song-drag')) return false
  const drafts = extractSongCartDraftsFromDrop(event)
  return drafts.some(
    (draft) => resolveSongTransfer({ originKind: draft.originKind }, { kind: 'recycleBin' }).ok
  )
}

/** 左侧回收站图标或回收站窗格的 dragover：支持购物车和普通列表拖拽，不可删时给出原因。 */
export const handleRecycleBinDragOver = (event: DragEvent): boolean => {
  if (isSongCartDrag()) {
    event.stopPropagation()
    const result = reportSongCartTarget(event, { kind: 'recycleBin' })
    return result.accepted
  }
  const allowed = canPlainDragDelete(event)
  if (!event.dataTransfer?.types?.includes('application/x-song-drag')) return false
  event.stopPropagation()
  if (allowed) event.preventDefault()
  event.dataTransfer.dropEffect = allowed ? 'move' : 'none'
  return allowed
}

/** 左侧回收站图标或回收站窗格的 drop：二次确认后按原来源删除或移除条目。 */
export const handleRecycleBinDrop = async (event: DragEvent): Promise<boolean> => {
  if (isSongCartDrag()) {
    event.preventDefault()
    event.stopPropagation()
    const evaluation = evaluateSongCartDrop({ kind: 'recycleBin' })
    const count = evaluation.decisions.filter(({ decision }) => decision.ok).length
    if (!count) return false
    if (!(await confirmDeleteCount(count))) return false
    await performSongCartDrop({ kind: 'recycleBin' }, { evaluation })
    return true
  }
  if (!event.dataTransfer?.types?.includes('application/x-song-drag')) return false
  event.preventDefault()
  event.stopPropagation()
  const runtime = useRuntimeStore()
  if (runtime.songDragCartOnly || runtime.songDragMode === 'external') return false
  const drafts = extractSongCartDraftsFromDrop(event)
  const requests: SongTransferRequest[] = []
  for (let i = 0; i < drafts.length; i += 1) {
    const decision = resolveSongTransfer(
      { originKind: drafts[i].originKind },
      { kind: 'recycleBin' }
    )
    if (decision.ok) requests.push({ key: String(i), item: drafts[i], action: decision.action })
  }
  if (!requests.length) return false
  if (!(await confirmDeleteCount(requests.length))) return false
  const result = await executeSongTransfers({ kind: 'recycleBin' }, requests)
  const cart = useSongCartStore()
  if (result.succeededKeys.size > 0) {
    cart.showToast(t('songCart.result.done', { count: result.succeededKeys.size }))
  }
  return result.succeededKeys.size > 0
}
