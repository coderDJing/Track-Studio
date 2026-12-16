import { computed, onUnmounted, ref, type Ref } from 'vue'
import { snapBlockInsertIndex } from '@shared/setOrderBlocks'
import {
  clearFloatingGhost,
  hideNativeDragImage,
  startTrackFloatingGhost
} from '@renderer/utils/floatingDragGhost'
import {
  createLockedDragAutoScroll,
  registerLockedAutoScrollClaim,
  resolveStickyHeaderHeight
} from '@renderer/utils/dragAutoScroll'
import { hitTestGhostInsertIndex, isGhostGapNoop, resolveDraggedIndexes } from './ghostDragGeometry'

type GhostPointer = { x: number; y: number }
type BlockRow = { id: string; blockId?: string }

export type RowGhostDragOptions = {
  rowsRoot: Ref<HTMLElement | null>
  viewportElement: Ref<HTMLElement | null>
  resolveScrollHost?: () => HTMLElement | null
  rowHeight: Ref<number>
  scrollLeft: Ref<number>
  /** 当前列表所有行的 rowKey，与 songs 同序。 */
  resolveRowKeys: () => string[]
  /** 当前列表的排歌块快照，与 songs 同序。 */
  resolveBlockRows: () => BlockRow[]
  /** 多选角标文案。 */
  countLabel: (count: number) => string
}

export type StartRowGhostDragPayload = {
  itemIds: string[]
  grabbedKey: string
  sourceRowElement: HTMLElement | null
  reorderEnabled: boolean
  title: string
  artist?: string
  techText?: string
  count?: number
}

/**
 * 歌曲列表拖拽视觉反馈与锁定自动滚动：
 * 1. 所有曲目拖拽统一展示紧凑浮动曲目卡片与多选叠卡角标。
 * 2. 列表内重排时自动识别吸顶表头下沿，提供宽触发带与持续按住巡航加速滚动（100 行约 1 秒直达）。
 * 3. 指针拉上表头或上下边缘垫片时持续跟随当前可视区首/末行，松手即可直接落位。
 */
export function useRowGhostDrag(options: RowGhostDragOptions) {
  const { rowsRoot, viewportElement, rowHeight, scrollLeft } = options
  const resolveHost = () => options.resolveScrollHost?.() ?? viewportElement.value ?? rowsRoot.value

  const active = ref(false)
  const reorderActive = ref(false)
  const insertIndex = ref<number | null>(null)
  const draggedKeys = ref<Set<string>>(new Set())

  let draggingIds: string[] = []
  let draggedIndexes: number[] = []
  let rowCount = 0
  let blockRows: BlockRow[] = []
  let edgeHover: 'top' | 'bottom' | null = null
  let lastPointerRaw: number | null | undefined
  let lastPointerY: number | undefined
  let lastRowsTop: number | undefined
  let pointer: GhostPointer | null = null
  let pointerInside = false
  let frameId: number | null = null
  let unregisterLockedClaim: (() => void) | null = null

  const ghostTransitionActive = computed(() => active.value)

  const resolveRowsTop = () => rowsRoot.value?.getBoundingClientRect().top ?? 0

  const resolveVisibleBounds = () => {
    const host = resolveHost()
    if (!host) return null
    const rect = host.getBoundingClientRect()
    const headerH = resolveStickyHeaderHeight(host)
    return {
      left: rect.left,
      right: rect.right,
      hostTop: rect.top,
      visibleTop: rect.top + headerH,
      visibleBottom: rect.bottom
    }
  }

  /** 原始索引 → 吸附后的落点；顺序不变或不可落时返回 null。 */
  const resolveTargetIndex = (
    rawIndex: number | null,
    itemIds: readonly string[],
    indexes: readonly number[],
    rows: readonly BlockRow[]
  ) => {
    if (rawIndex === null || !indexes.length || !rows.length) return null
    const snapped = snapBlockInsertIndex(rows, itemIds, rawIndex)
    return isGhostGapNoop(indexes, snapped) ? null : snapped
  }

  const hitTestPointer = (
    pointerY: number,
    rowsTop: number,
    indexes: readonly number[],
    count: number
  ) =>
    hitTestGhostInsertIndex({
      pointerY,
      rowsTop,
      rowHeight: rowHeight.value,
      rowCount: count,
      draggedIndexes: indexes
    })

  /** 计算顶部/底部垫片（含吸顶表头）对应的当前可视区边缘原始行索引。 */
  const resolveVisibleEdgeRawIndex = (edge: 'top' | 'bottom', rowsTop: number, count: number) => {
    const rh = Math.max(1, rowHeight.value || 30)
    const bounds = resolveVisibleBounds()
    if (!bounds || count <= 0) {
      return edge === 'top' ? 0 : count
    }
    if (edge === 'top') {
      const offsetPx = bounds.visibleTop - rowsTop
      if (offsetPx <= 2) return 0
      return Math.max(0, Math.min(count, Math.round(offsetPx / rh)))
    }
    const bottomOffsetPx = bounds.visibleBottom - rowsTop
    if (bottomOffsetPx >= count * rh - 2) return count
    return Math.max(0, Math.min(count, Math.round(bottomOffsetPx / rh)))
  }

  const recomputeFromPointer = () => {
    if (!active.value || !reorderActive.value) return
    const rowsTop = resolveRowsTop()

    if (edgeHover !== null) {
      const rawEdge = resolveVisibleEdgeRawIndex(edgeHover, rowsTop, rowCount)
      lastPointerRaw = rawEdge
      const next = resolveTargetIndex(rawEdge, draggingIds, draggedIndexes, blockRows)
      if (insertIndex.value !== next) insertIndex.value = next
      return
    }

    if (!pointer) {
      if (insertIndex.value !== null) insertIndex.value = null
      lastPointerRaw = undefined
      return
    }

    // 指针水平仍在当前歌曲窗格内但上移到表头/工具栏上方或下移到底边下方时，继续跟随可视区首/末行预览
    if (!pointerInside) {
      const bounds = resolveVisibleBounds()
      const withinHorizontal =
        !!bounds && pointer.x >= bounds.left - 36 && pointer.x <= bounds.right + 36
      if (withinHorizontal && bounds) {
        if (pointer.y >= bounds.hostTop - 8 && pointer.y < bounds.visibleTop) {
          const rawTop = resolveVisibleEdgeRawIndex('top', rowsTop, rowCount)
          lastPointerRaw = rawTop
          insertIndex.value = resolveTargetIndex(rawTop, draggingIds, draggedIndexes, blockRows)
          return
        }
        if (pointer.y > bounds.visibleBottom && pointer.y <= bounds.visibleBottom + 8) {
          const rawBottom = resolveVisibleEdgeRawIndex('bottom', rowsTop, rowCount)
          lastPointerRaw = rawBottom
          insertIndex.value = resolveTargetIndex(rawBottom, draggingIds, draggedIndexes, blockRows)
          return
        }
      }
      if (insertIndex.value !== null) insertIndex.value = null
      lastPointerRaw = undefined
      return
    }

    if (pointer.y === lastPointerY && rowsTop === lastRowsTop && lastPointerRaw !== undefined) {
      return
    }
    lastPointerY = pointer.y
    lastRowsTop = rowsTop
    const rawIndex = hitTestPointer(pointer.y, rowsTop, draggedIndexes, rowCount).insertIndex
    if (rawIndex === lastPointerRaw) return
    lastPointerRaw = rawIndex
    insertIndex.value = resolveTargetIndex(rawIndex, draggingIds, draggedIndexes, blockRows)
  }

  const lockedScroller = createLockedDragAutoScroll({
    resolveHost,
    onScroll: () => {
      lastRowsTop = undefined
      recomputeFromPointer()
    }
  })

  const onFrame = () => {
    frameId = null
    if (!active.value || !reorderActive.value) return
    recomputeFromPointer()
    frameId = requestAnimationFrame(onFrame)
  }

  const onWindowDragOver = (event: DragEvent) => {
    if (!active.value || !reorderActive.value) return
    if (event.clientX !== 0 || event.clientY !== 0) {
      pointer = { x: event.clientX, y: event.clientY }
      lockedScroller.updatePointer(pointer)
    }
    const root = rowsRoot.value
    const target = event.target
    pointerInside = !!root && target instanceof Node && root.contains(target)
    if (pointerInside) edgeHover = null
    recomputeFromPointer()
  }

  let attachedSourceRow: HTMLElement | null = null

  const detachSourceRowDragEnd = () => {
    if (!attachedSourceRow) return
    attachedSourceRow.removeEventListener('dragend', onWindowDragEnd)
    attachedSourceRow = null
  }

  const onWindowDragEnd = () => {
    clearRowGhostDrag()
  }

  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') clearRowGhostDrag()
  }

  const onWindowPointerMove = (event: PointerEvent) => {
    if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
      clearRowGhostDrag()
    }
  }

  const attachListeners = () => {
    window.addEventListener('dragover', onWindowDragOver, true)
    window.addEventListener('dragend', onWindowDragEnd, true)
    window.addEventListener('drop', onWindowDragEnd, true)
    window.addEventListener('blur', onWindowDragEnd)
    window.addEventListener('keydown', onWindowKeyDown, true)
    window.addEventListener('pointermove', onWindowPointerMove, true)
  }

  const detachListeners = () => {
    detachSourceRowDragEnd()
    window.removeEventListener('dragover', onWindowDragOver, true)
    window.removeEventListener('dragend', onWindowDragEnd, true)
    window.removeEventListener('drop', onWindowDragEnd, true)
    window.removeEventListener('blur', onWindowDragEnd)
    window.removeEventListener('keydown', onWindowKeyDown, true)
    window.removeEventListener('pointermove', onWindowPointerMove, true)
  }

  const stopLockedScroller = () => {
    lockedScroller.stop()
    if (unregisterLockedClaim) {
      unregisterLockedClaim()
      unregisterLockedClaim = null
    }
  }

  const startRowGhostDrag = (
    event: { clientX: number; clientY: number },
    payload: StartRowGhostDragPayload
  ) => {
    stopLockedScroller()
    detachSourceRowDragEnd()
    if (payload.sourceRowElement) {
      attachedSourceRow = payload.sourceRowElement
      attachedSourceRow.addEventListener('dragend', onWindowDragEnd, { once: true })
    }
    const itemIds = payload.itemIds.filter(Boolean)
    const effectiveCount = Math.max(1, payload.count || itemIds.length || 1)

    startTrackFloatingGhost(event, {
      title: payload.title,
      artist: payload.artist,
      techText: payload.techText,
      count: effectiveCount,
      countLabel: effectiveCount > 1 ? options.countLabel(effectiveCount) : undefined,
      sourceElement: payload.sourceRowElement
    })

    draggedKeys.value = new Set(itemIds.length ? itemIds : [payload.grabbedKey].filter(Boolean))
    active.value = true
    insertIndex.value = null
    edgeHover = null
    lastPointerRaw = undefined
    lastPointerY = undefined
    lastRowsTop = undefined
    pointer = { x: event.clientX, y: event.clientY }
    pointerInside = false

    if (payload.reorderEnabled && itemIds.length > 0) {
      const rowKeys = options.resolveRowKeys()
      const indexes = resolveDraggedIndexes(rowKeys, itemIds)
      if (indexes.length > 0) {
        reorderActive.value = true
        draggingIds = [...itemIds]
        draggedIndexes = indexes
        rowCount = rowKeys.length
        blockRows = options.resolveBlockRows()
        unregisterLockedClaim = registerLockedAutoScrollClaim(() =>
          lockedScroller.isClaimingPointer()
        )
        lockedScroller.start(pointer)
        attachListeners()
        if (frameId === null) frameId = requestAnimationFrame(onFrame)
        return
      }
    }

    reorderActive.value = false
    draggingIds = []
    draggedIndexes = []
    rowCount = 0
    blockRows = []
    attachListeners()
  }

  /** 指针悬停在上下边缘垫片（含吸顶表头）时标记边缘跟随。 */
  const setRowGhostEdgeHover = (edge: 'top' | 'bottom' | null) => {
    if (!active.value || !reorderActive.value) return
    edgeHover = edge
    recomputeFromPointer()
  }

  /** 松手时的最终落点。 */
  const resolveReorderTargetIndex = (pointerY: number, itemIds: readonly string[]) => {
    const rowKeys = reorderActive.value ? null : options.resolveRowKeys()
    const rows = reorderActive.value ? blockRows : options.resolveBlockRows()
    const indexes = rowKeys ? resolveDraggedIndexes(rowKeys, itemIds) : draggedIndexes
    const count = rowKeys ? rowKeys.length : rowCount
    if (!indexes.length || count <= 0) return null
    const hit = hitTestPointer(pointerY, resolveRowsTop(), indexes, count)
    return resolveTargetIndex(hit.insertIndex, itemIds, indexes, rows)
  }

  /** 顶部（含表头）或底部垫片松手时的最终落点，跟随当前滚动位置下的可视边缘行。 */
  const resolveEdgeTargetIndex = (edge: 'top' | 'bottom', itemIds: readonly string[]) => {
    const rowKeys = reorderActive.value ? null : options.resolveRowKeys()
    const rows = reorderActive.value ? blockRows : options.resolveBlockRows()
    const indexes = rowKeys ? resolveDraggedIndexes(rowKeys, itemIds) : draggedIndexes
    const count = rowKeys ? rowKeys.length : rowCount
    if (!indexes.length || count <= 0) return null
    const rawEdge = resolveVisibleEdgeRawIndex(edge, resolveRowsTop(), count)
    return resolveTargetIndex(rawEdge, itemIds, indexes, rows)
  }

  const commitRowGhostDrop = (_targetIndex: number | null) => {
    clearRowGhostDrag()
  }

  const clearRowGhostDrag = () => {
    stopLockedScroller()
    if (!active.value && !reorderActive.value) {
      detachSourceRowDragEnd()
      return
    }
    active.value = false
    reorderActive.value = false
    insertIndex.value = null
    draggedKeys.value = new Set()
    draggingIds = []
    draggedIndexes = []
    blockRows = []
    rowCount = 0
    edgeHover = null
    lastPointerRaw = undefined
    lastPointerY = undefined
    lastRowsTop = undefined
    pointer = null
    pointerInside = false
    if (frameId !== null) {
      cancelAnimationFrame(frameId)
      frameId = null
    }
    detachListeners()
    clearFloatingGhost(true)
  }

  const isGhostSlotRow = (rowKey: string) =>
    active.value && !!rowKey && draggedKeys.value.has(rowKey)

  const insertIndicatorStyle = computed<Record<string, string> | null>(() => {
    if (!active.value || !reorderActive.value || insertIndex.value === null) return null
    const rh = Math.max(1, rowHeight.value || 30)
    const totalHeight = Math.max(rh, rowCount * rh)
    const rawY = insertIndex.value * rh
    const clampedY = Math.max(2, Math.min(totalHeight - 2, rawY))
    const leftPx = Math.max(0, Math.round(scrollLeft.value || 0))
    const viewWidth = viewportElement.value?.clientWidth || rowsRoot.value?.clientWidth || 0
    return {
      top: `${Math.round(clampedY)}px`,
      left: `${leftPx}px`,
      width: viewWidth > 0 ? `${viewWidth}px` : '100%'
    }
  })

  onUnmounted(() => {
    const wasActive = active.value || reorderActive.value
    stopLockedScroller()
    if (frameId !== null) cancelAnimationFrame(frameId)
    frameId = null
    detachListeners()
    if (wasActive) clearFloatingGhost(false)
  })

  return {
    ghostTransitionActive,
    isGhostSlotRow,
    insertIndicatorStyle,
    startRowGhostDrag,
    setRowGhostEdgeHover,
    resolveReorderTargetIndex,
    resolveEdgeTargetIndex,
    commitRowGhostDrop,
    clearRowGhostDrag,
    hideNativeDragImage
  }
}
