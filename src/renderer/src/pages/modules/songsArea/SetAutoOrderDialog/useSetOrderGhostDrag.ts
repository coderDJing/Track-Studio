import { computed, onUnmounted, ref, type Ref } from 'vue'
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

/**
 * 自动排歌 dialog 的拖拽重排反馈与锁定自动滚动：
 * 1. 使用统一紧凑浮动曲目卡片（标题、艺人、BPM·调性与多选叠卡角标）。
 * 2. 自动识别吸顶 thead 下沿，支持宽触发区与持续按住巡航加速滚动（无需来回晃动鼠标）。
 * 3. 目标插入边界渲染带锚点圆环的 2px 高亮插入线。
 */

type GhostPointer = { x: number; y: number }

export type SetOrderGhostTarget = { insertRowIndex: number; targetIndex: number }

export type SetOrderGhostDragOptions = {
  rowsRoot: Ref<HTMLElement | null>
  viewportElement: Ref<HTMLElement | null>
  /** 当前渲染顺序里所有行的 key（提示行也算），与行一一对应。 */
  resolveRowKeys: () => string[]
  /** 原始行索引 → 吸附后的落点；顺序不变或不可落时返回 null。 */
  resolveTarget: (
    rawRowIndex: number | null,
    movingIds: readonly string[]
  ) => SetOrderGhostTarget | null
  onDrop: (target: SetOrderGhostTarget | null) => void
  countLabel: (count: number) => string
}

const escapeKey = (key: string) =>
  typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(key) : key

const normalizeTrackRowKey = (id: string) => (id.startsWith('track:') ? id : `track:${id}`)

function extractTrackMetaFromRow(rowElement: HTMLElement | null): {
  title: string
  artist: string
  techText: string
} {
  if (!rowElement) return { title: 'Track', artist: '', techText: '' }
  const titleEl =
    rowElement.querySelector('.set-auto-order-track .ellipsis') ??
    rowElement.querySelector('td:nth-child(2)')
  const artistEl = rowElement.querySelector('.set-auto-order-artist')
  const bpmText = rowElement.querySelector('.order-bpm')?.textContent?.trim() ?? ''
  const keyText = rowElement.querySelector('.order-key')?.textContent?.trim() ?? ''
  const techParts = [bpmText, keyText].filter(
    (part) => part.length > 0 && part !== '-' && part !== '--'
  )
  return {
    title: String(titleEl?.textContent || '').trim() || 'Track',
    artist: String(artistEl?.textContent || '').trim(),
    techText: techParts.join(' · ')
  }
}

export function useSetOrderGhostDrag(options: SetOrderGhostDragOptions) {
  const { rowsRoot, viewportElement } = options
  const resolveHost = () => viewportElement.value ?? rowsRoot.value

  const active = ref(false)
  const insertRowIndex = ref<number | null>(null)
  const draggedKeys = ref<Set<string>>(new Set())

  let movingIds: string[] = []
  let target: SetOrderGhostTarget | null = null
  let pointer: GhostPointer | null = null
  let indicatorElement: HTMLElement | null = null
  let unregisterLockedClaim: (() => void) | null = null

  const ghostTransitionActive = computed(() => active.value)

  const findRowElement = (key: string) =>
    (rowsRoot.value?.querySelector(`tr[data-row-key="${escapeKey(key)}"]`) as HTMLElement | null) ??
    null

  /** 渲染出来的行 → 全局行索引。 */
  const renderedRows = () => {
    const root = rowsRoot.value
    if (!root) return []
    const rowKeys = options.resolveRowKeys()
    const indexByKey = new Map(rowKeys.map((key, index) => [key, index]))
    return Array.from(root.querySelectorAll<HTMLElement>('tr[data-row-key]')).flatMap((element) => {
      const index = indexByKey.get(element.dataset.rowKey || '')
      return index === undefined ? [] : [{ element, index }]
    })
  }

  const hitTestRow = (pointerY: number): number | null => {
    const rows = renderedRows()
    if (!rows.length) return null
    const first = rows[0]!
    if (pointerY < first.element.getBoundingClientRect().top) return first.index
    for (const row of rows) {
      const rect = row.element.getBoundingClientRect()
      if (pointerY < rect.bottom) {
        return pointerY < rect.top + rect.height / 2 ? row.index : row.index + 1
      }
    }
    return rows[rows.length - 1]!.index + 1
  }

  const resolveIndicatorY = (rowIndex: number): number | null => {
    const rows = renderedRows()
    if (!rows.length) return null
    const exact = rows.find((entry) => entry.index === rowIndex)
    if (exact) return exact.element.getBoundingClientRect().top
    const prev = [...rows].reverse().find((entry) => entry.index < rowIndex)
    if (prev) return prev.element.getBoundingClientRect().bottom
    return rows[0]!.element.getBoundingClientRect().top
  }

  const syncIndicatorElement = () => {
    const idx = insertRowIndex.value
    const container = resolveHost()
    if (!active.value || idx === null || !container) {
      if (indicatorElement) indicatorElement.style.display = 'none'
      return
    }
    const y = resolveIndicatorY(idx)
    const cRect = container.getBoundingClientRect()
    const visibleTop = cRect.top + resolveStickyHeaderHeight(container)
    if (y === null || y < visibleTop - 4 || y > cRect.bottom + 4) {
      if (indicatorElement) indicatorElement.style.display = 'none'
      return
    }
    if (!indicatorElement) {
      const el = document.createElement('div')
      el.className = 'song-reorder-drop-indicator--fixed'
      el.setAttribute('aria-hidden', 'true')
      document.body.appendChild(el)
      indicatorElement = el
    }
    const clampedY = Math.round(Math.max(visibleTop + 1, Math.min(cRect.bottom - 2, y)))
    indicatorElement.style.display = ''
    indicatorElement.style.top = `${clampedY}px`
    indicatorElement.style.left = `${Math.round(cRect.left + 1)}px`
    indicatorElement.style.width = `${Math.max(0, Math.round(cRect.width - 2))}px`
  }

  const removeIndicatorElement = () => {
    indicatorElement?.remove()
    indicatorElement = null
  }

  const recomputeFromPointer = () => {
    if (!active.value) return
    const container = resolveHost()
    if (!pointer || !container) {
      target = null
      insertRowIndex.value = null
      syncIndicatorElement()
      return
    }
    const rect = container.getBoundingClientRect()
    const withinHorizontal = pointer.x >= rect.left - 36 && pointer.x <= rect.right + 36
    const withinVertical = pointer.y >= rect.top - 8 && pointer.y <= rect.bottom + 8
    if (!withinHorizontal || !withinVertical) {
      target = null
      insertRowIndex.value = null
      syncIndicatorElement()
      return
    }
    const visibleTop = rect.top + resolveStickyHeaderHeight(container)
    const clampedPointerY = Math.max(visibleTop + 2, Math.min(rect.bottom - 2, pointer.y))
    const rawRowIndex = hitTestRow(clampedPointerY)
    const next = options.resolveTarget(rawRowIndex, movingIds)
    target = next
    insertRowIndex.value = next ? next.insertRowIndex : null
    syncIndicatorElement()
  }

  const lockedScroller = createLockedDragAutoScroll({
    resolveHost,
    onScroll: recomputeFromPointer
  })

  const stopLockedScroller = () => {
    lockedScroller.stop()
    if (unregisterLockedClaim) {
      unregisterLockedClaim()
      unregisterLockedClaim = null
    }
  }

  let attachedSourceRow: HTMLElement | null = null

  const detachSourceRowDragEnd = () => {
    if (!attachedSourceRow) return
    attachedSourceRow.removeEventListener('dragend', onWindowDragEnd)
    attachedSourceRow = null
  }

  const onWindowDragOver = (event: DragEvent) => {
    if (!active.value) return
    if (event.clientX !== 0 || event.clientY !== 0) {
      pointer = { x: event.clientX, y: event.clientY }
      lockedScroller.updatePointer(pointer)
    }
    recomputeFromPointer()
    if (target) {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    } else if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'none'
    }
  }

  const onWindowDrop = (event: DragEvent) => {
    if (!active.value) return
    event.preventDefault()
    if (event.clientX !== 0 || event.clientY !== 0) {
      pointer = { x: event.clientX, y: event.clientY }
    }
    recomputeFromPointer()
    const finalTarget = target
    clearGhostDrag()
    options.onDrop(finalTarget)
  }

  const onWindowDragEnd = () => {
    clearGhostDrag()
  }

  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') clearGhostDrag()
  }

  const onWindowPointerMove = (event: PointerEvent) => {
    if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
      clearGhostDrag()
    }
  }

  const attachListeners = () => {
    window.addEventListener('dragover', onWindowDragOver, true)
    window.addEventListener('drop', onWindowDrop, true)
    window.addEventListener('dragend', onWindowDragEnd, true)
    window.addEventListener('blur', onWindowDragEnd)
    window.addEventListener('keydown', onWindowKeyDown, true)
    window.addEventListener('pointermove', onWindowPointerMove, true)
  }

  const detachListeners = () => {
    detachSourceRowDragEnd()
    window.removeEventListener('dragover', onWindowDragOver, true)
    window.removeEventListener('drop', onWindowDrop, true)
    window.removeEventListener('dragend', onWindowDragEnd, true)
    window.removeEventListener('blur', onWindowDragEnd)
    window.removeEventListener('keydown', onWindowKeyDown, true)
    window.removeEventListener('pointermove', onWindowPointerMove, true)
  }

  const startGhostDrag = (
    event: { clientX: number; clientY: number },
    payload: { itemIds: string[]; grabbedKey: string; sourceRowElement: HTMLElement | null }
  ) => {
    stopLockedScroller()
    const itemIds = payload.itemIds.filter(Boolean)
    if (!itemIds.length) return
    const rowKeys = new Set(options.resolveRowKeys())
    const normalizedTrackKeys = itemIds.map(normalizeTrackRowKey)
    if (
      !normalizedTrackKeys.some((key) => rowKeys.has(key)) &&
      !itemIds.some((id) => rowKeys.has(id))
    ) {
      return
    }

    const sourceRow =
      payload.sourceRowElement ??
      findRowElement(normalizeTrackRowKey(payload.grabbedKey)) ??
      findRowElement(normalizedTrackKeys[0] || '')
    detachSourceRowDragEnd()
    if (sourceRow) {
      attachedSourceRow = sourceRow
      attachedSourceRow.addEventListener('dragend', onWindowDragEnd, { once: true })
    }
    const meta = extractTrackMetaFromRow(sourceRow)

    startTrackFloatingGhost(event, {
      title: meta.title,
      artist: meta.artist,
      techText: meta.techText,
      count: itemIds.length,
      countLabel: itemIds.length > 1 ? options.countLabel(itemIds.length) : undefined,
      sourceElement: sourceRow
    })

    movingIds = [...itemIds]
    draggedKeys.value = new Set([...itemIds, ...normalizedTrackKeys])
    pointer = { x: event.clientX, y: event.clientY }
    target = null
    active.value = true
    insertRowIndex.value = null
    unregisterLockedClaim = registerLockedAutoScrollClaim(() => lockedScroller.isClaimingPointer())
    lockedScroller.start(pointer)
    attachListeners()
  }

  const clearGhostDrag = () => {
    stopLockedScroller()
    if (!active.value) {
      detachSourceRowDragEnd()
      removeIndicatorElement()
      return
    }
    active.value = false
    insertRowIndex.value = null
    draggedKeys.value = new Set()
    movingIds = []
    target = null
    pointer = null
    detachListeners()
    removeIndicatorElement()
    clearFloatingGhost(true)
  }

  const isGhostSlotRow = (rowKey: string) => active.value && draggedKeys.value.has(rowKey)

  const resolveRowTransform = (_rowIndex: number) => undefined

  onUnmounted(() => {
    const wasActive = active.value
    stopLockedScroller()
    detachListeners()
    removeIndicatorElement()
    if (wasActive) clearFloatingGhost(false)
  })

  return {
    insertRowIndex,
    ghostTransitionActive,
    isGhostSlotRow,
    resolveRowTransform,
    startGhostDrag,
    clearGhostDrag,
    hideNativeDragImage
  }
}
