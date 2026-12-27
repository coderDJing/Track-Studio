import { computed, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import { t } from '@renderer/utils/translate'
import rightClickMenu from '@renderer/components/rightClickMenu'
import type { IMenu } from '../../../../../../types/globals'
import { v4 as uuidV4 } from 'uuid'
import {
  applySetOrderBlockEdit,
  expandBlockMemberIds,
  setOrderBlockActionForOrderedIds,
  snapBlockInsertIndex,
  type SetOrderBlock
} from '@shared/setOrderBlocks'
import {
  buildReorderedSetPreviewIds,
  buildSetPreviewBlockRows,
  rangeSetPreviewIdsBetween
} from './setAutoOrderInteraction'
import { useSetOrderGhostDrag } from './useSetOrderGhostDrag'

export function useSetAutoOrderManualEdit(params: {
  blocks: ShallowRef<SetOrderBlock[]>
  selectedIds: Ref<string[]>
  selectionAnchor: Ref<number>
  selectionFocus: Ref<number>
  previewOrderIds: Ref<string[] | null>
  draggingIds: Ref<string[]>
  blocksDirty: Ref<boolean>
  suppressRowClickUntil: Ref<number>
  busy: Ref<boolean>
  loading: Ref<boolean>
  notice: Ref<string>
  orderedPreviewIds: ComputedRef<string[]>
  rowKeys: () => string[]
  rowIndexToTrackIndex: (rowIndex: number) => number
  trackIndexToRowIndex: (trackIndex: number) => number
  blockByItem: ComputedRef<Map<string, string>>
  rowsRoot: Readonly<Ref<HTMLElement | null>>
  viewportElement: Readonly<Ref<HTMLElement | null>>
}) {
  const {
    blocks,
    selectedIds,
    selectionAnchor,
    selectionFocus,
    previewOrderIds,
    draggingIds,
    blocksDirty,
    suppressRowClickUntil,
    busy,
    loading,
    notice,
    orderedPreviewIds,
    rowKeys,
    rowIndexToTrackIndex,
    trackIndexToRowIndex,
    blockByItem,
    rowsRoot,
    viewportElement
  } = params

  function currentPreviewIds() {
    return orderedPreviewIds.value
  }

  function selectRange(ids: string[], from: number, to: number) {
    const start = Math.min(from, to)
    const end = Math.max(from, to)
    selectedIds.value = ids.slice(start, end + 1)
    selectionAnchor.value = from
    selectionFocus.value = to
  }

  function selectPreviewRow(event: MouseEvent, position: number) {
    if (event.target instanceof Element && event.target.closest('button')) return
    if (Date.now() < suppressRowClickUntil.value) return
    selectPosition(event, position)
  }

  function selectPosition(event: MouseEvent | KeyboardEvent, position: number) {
    const ids = currentPreviewIds()
    const id = ids[position]
    if (!id) return
    if (event.shiftKey && selectionAnchor.value >= 0) {
      selectRange(ids, selectionAnchor.value, position)
      return
    }
    selectionAnchor.value = position
    selectionFocus.value = position
    if (event.metaKey || event.ctrlKey) {
      const next = new Set(selectedIds.value)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      selectedIds.value = [...next]
      return
    }
    selectedIds.value = [id]
  }

  function previewBlockRows() {
    return buildSetPreviewBlockRows(currentPreviewIds(), blockByItem.value)
  }

  function buildReorderedIds(sourceIds: readonly string[], targetIndex: number) {
    return buildReorderedSetPreviewIds(
      currentPreviewIds(),
      blockByItem.value,
      sourceIds,
      targetIndex
    )
  }

  function reorderPreview(sourceIds: readonly string[], targetIndex: number) {
    const built = buildReorderedIds(sourceIds, targetIndex)
    if (!built) return
    previewOrderIds.value = built.next
    selectedIds.value = built.next.filter((id) => built.movingSet.has(id))
    selectionAnchor.value = selectionFocus.value = built.next.indexOf(selectedIds.value[0])
  }

  const {
    insertRowIndex,
    ghostTransitionActive,
    isGhostSlotRow,
    resolveRowTransform,
    startGhostDrag,
    clearGhostDrag,
    hideNativeDragImage
  } = useSetOrderGhostDrag({
    rowsRoot,
    viewportElement,
    resolveRowKeys: rowKeys,
    resolveTarget: (rawRowIndex, movingIds) => {
      if (rawRowIndex === null || !movingIds.length) return null
      const snapped = snapBlockInsertIndex(
        previewBlockRows(),
        movingIds,
        rowIndexToTrackIndex(rawRowIndex)
      )
      if (!buildReorderedIds(movingIds, snapped)) return null
      return { insertRowIndex: trackIndexToRowIndex(snapped), targetIndex: snapped }
    },
    onDrop: (target) => {
      const moving = draggingIds.value
      draggingIds.value = []
      suppressRowClickUntil.value = Date.now() + 400
      if (!target) return
      reorderPreview(moving, target.targetIndex)
    },
    countLabel: (count) => t('tracks.dragGhostCount', { count })
  })

  // Drag previews only affect the chart until the user drops the rows.
  const flowOrder = computed(() => {
    const index = insertRowIndex.value
    if (index === null) return orderedPreviewIds.value
    return (
      buildReorderedIds(draggingIds.value, rowIndexToTrackIndex(index))?.next ??
      orderedPreviewIds.value
    )
  })

  function onRowDragStart(event: DragEvent, position: number) {
    if (busy.value || loading.value || event.shiftKey || event.ctrlKey || event.metaKey) {
      event.preventDefault()
      return
    }
    const ids = currentPreviewIds()
    const id = ids[position]
    if (!id || !event.dataTransfer) {
      event.preventDefault()
      return
    }
    const selected = selectedIds.value.includes(id) ? selectedIds.value : [id]
    const moving = expandBlockMemberIds(previewBlockRows(), selected)
    draggingIds.value = moving
    selectedIds.value = moving.filter((itemId) => ids.includes(itemId))
    selectionAnchor.value = position
    selectionFocus.value = position
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', moving.join(','))
    startGhostDrag(event, {
      itemIds: moving,
      grabbedKey: 'track:' + id,
      sourceRowElement: event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    })
    if (event.isTrusted) hideNativeDragImage(event)
  }

  function onRowDragEnd() {
    clearGhostDrag()
    draggingIds.value = []
    suppressRowClickUntil.value = Date.now() + 400
  }

  function applyPreviewBlockEdit(op: 'lock' | 'unlock', itemIds: readonly string[]) {
    if (busy.value || loading.value) return
    notice.value = ''
    const next = applySetOrderBlockEdit(orderedPreviewIds.value, blocks.value, op, itemIds)
    if (!next) {
      notice.value = t(
        op === 'lock' && itemIds.length >= 2
          ? 'playlist.setAutoOrderBlockNeedRun'
          : 'playlist.setAutoOrderBlockFailed'
      )
      return
    }
    const nextWithIds = next.map((block) => (block.id.trim() ? block : { ...block, id: uuidV4() }))
    blocks.value = nextWithIds
    blocksDirty.value = true
    // A lock edit changes which range undos are valid even if the order stays the same.
    previewOrderIds.value = [...currentPreviewIds()]
    if (op === 'lock') selectedIds.value = [...itemIds]
    notice.value = t(
      op === 'lock' ? 'playlist.setAutoOrderBlockSaved' : 'playlist.setAutoOrderBlockRemoved'
    )
  }

  async function onPreviewContextMenu(event: MouseEvent, position: number) {
    event.preventDefault()
    event.stopPropagation()
    if (busy.value || loading.value) return
    const ids = currentPreviewIds()
    const id = ids[position]
    if (!id) return
    if (!selectedIds.value.includes(id)) {
      selectedIds.value = [id]
      selectionAnchor.value = position
      selectionFocus.value = position
    }
    const op = setOrderBlockActionForOrderedIds(
      orderedPreviewIds.value,
      selectedIds.value,
      blocks.value
    )
    const item: IMenu =
      op === 'unlock'
        ? { menuName: 'playlist.setAutoOrderUnlockBlock' }
        : {
            menuName: 'playlist.setAutoOrderLockBlock',
            disabled: op !== 'lock',
            disabledReasonKey:
              selectedIds.value.length >= 2
                ? 'playlist.setAutoOrderBlockNeedRun'
                : 'playlist.setAutoOrderBlockSelectHint'
          }
    const result = await rightClickMenu({ menuArr: [[item]], clickEvent: event })
    if (result === 'cancel' || result.disabled) return
    if (result.menuName === 'playlist.setAutoOrderUnlockBlock') {
      applyPreviewBlockEdit('unlock', selectedIds.value)
    } else if (result.menuName === 'playlist.setAutoOrderLockBlock') {
      applyPreviewBlockEdit('lock', selectedIds.value)
    }
  }

  function runRowLock(songId: string) {
    if (busy.value || loading.value) return
    notice.value = ''
    if (blockByItem.value.get(songId)) {
      applyPreviewBlockEdit('unlock', [songId])
      return
    }
    const ids = currentPreviewIds()
    let itemIds: string[]
    if (selectedIds.value.includes(songId) && selectedIds.value.length >= 2) {
      itemIds = [...selectedIds.value]
    } else if (selectedIds.value.length === 1 && selectedIds.value[0] !== songId) {
      itemIds = rangeSetPreviewIdsBetween(ids, selectedIds.value[0]!, songId)
    } else if (selectedIds.value.length >= 2) {
      itemIds = rangeSetPreviewIdsBetween(ids, selectedIds.value[0]!, songId)
      if (itemIds.length < 2) itemIds = [...selectedIds.value, songId]
    } else {
      notice.value = t('playlist.setAutoOrderBlockSelectHint')
      selectedIds.value = [songId]
      selectionAnchor.value = ids.indexOf(songId)
      return
    }
    if (
      itemIds.length < 2 ||
      setOrderBlockActionForOrderedIds(orderedPreviewIds.value, itemIds, blocks.value) !== 'lock'
    ) {
      notice.value = t(
        itemIds.length >= 2
          ? 'playlist.setAutoOrderBlockNeedRun'
          : 'playlist.setAutoOrderBlockSelectHint'
      )
      selectedIds.value = [songId]
      return
    }
    applyPreviewBlockEdit('lock', itemIds)
  }

  return {
    flowOrder,
    ghostTransitionActive,
    isGhostSlotRow,
    resolveRowTransform,
    currentPreviewIds,
    selectPosition,
    selectPreviewRow,
    onRowDragStart,
    onRowDragEnd,
    applyPreviewBlockEdit,
    onPreviewContextMenu,
    runRowLock
  }
}
