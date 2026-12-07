import { computed, onUnmounted, ref, type Ref } from 'vue'
import { snapBlockInsertIndex } from '@shared/setOrderBlocks'
import {
  hitTestGhostInsertIndex,
  isGhostGapNoop,
  resolveDraggedIndexes,
  resolveGhostGapHeight,
  resolveGhostRowShift
} from './ghostDragGeometry'

type GhostPointer = { x: number; y: number }
type BlockRow = { id: string; blockId?: string }

export type RowGhostDragOptions = {
  rowsRoot: Ref<HTMLElement | null>
  viewportElement: Ref<HTMLElement | null>
  rowHeight: Ref<number>
  scrollLeft: Ref<number>
  /** 当前列表所有行的 rowKey，与 songs 同序。 */
  resolveRowKeys: () => string[]
  /** 当前列表的排歌块快照，与 songs 同序。 */
  resolveBlockRows: () => BlockRow[]
  /** 多选角标文案。 */
  countLabel: (count: number) => string
}

const MAX_STACKED_CARDS = 3
const STACK_OFFSET_PX = 6
const LEAVE_ANIMATION_MS = 140
/** 松手后让位过渡多留一会儿，行才能平滑归位而不是瞬移。 */
const SETTLE_ANIMATION_MS = 180

const findRowElement = (root: HTMLElement | null, rowKey: string) => {
  if (!root || !rowKey) return null
  const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(rowKey) : rowKey
  return root.querySelector(`[data-rowkey="${escaped}"]`) as HTMLElement | null
}

/** 克隆行内容作为卡片；canvas 需要把位图一起搬过去，否则克隆出来是空白。 */
const cloneRowCard = (rowElement: HTMLElement) => {
  const content =
    (rowElement.querySelector('.song-row-content') as HTMLElement | null) ?? rowElement
  const card = content.cloneNode(true) as HTMLElement
  card.classList.add('song-ghost-drag__card')
  card.removeAttribute('id')
  card.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))

  const sourceCanvases = content.querySelectorAll('canvas')
  const clonedCanvases = card.querySelectorAll('canvas')
  clonedCanvases.forEach((canvas, index) => {
    const source = sourceCanvases[index]
    if (!source) return
    canvas.width = source.width
    canvas.height = source.height
    const context = canvas.getContext('2d')
    if (!context) return
    try {
      context.drawImage(source, 0, 0)
    } catch {
      // 波形位图复制失败时保持空白卡片，不影响拖拽本身。
    }
  })
  return card
}

/**
 * 幽灵拖拽：被拖的行变成跟随指针的叠卡，原位留虚线空槽，
 * 插入点下方的行整体下移让开缝隙。落点判定只用原始几何，位移纯视觉。
 */
export function useRowGhostDrag(options: RowGhostDragOptions) {
  const { rowsRoot, viewportElement, rowHeight, scrollLeft } = options

  const active = ref(false)
  /** 松手后仍需保留让位过渡的一小段时间。 */
  const settling = ref(false)
  const insertIndex = ref<number | null>(null)
  const gapHeight = ref(0)
  const draggedKeys = ref<Set<string>>(new Set())

  let draggingIds: string[] = []
  let draggedIndexes: number[] = []
  let rowCount = 0
  // 拖拽期间列表不变，块快照只取一次，避免每帧重建整表映射。
  let blockRows: BlockRow[] = []
  /** 指针停在上下边缘垫片上时由垫片直接给原始插入点；undefined 表示仍由指针决定。 */
  let edgeRawIndex: number | undefined
  let lastPointerRaw: number | null | undefined
  let lastPointerY: number | undefined
  let lastRowsTop: number | undefined
  let pointer: GhostPointer | null = null
  let pointerInside = false
  let grabOffset: GhostPointer = { x: 0, y: 0 }
  let ghostPosition: GhostPointer = { x: 0, y: 0 }
  let ghostElement: HTMLElement | null = null
  let leavingElement: HTMLElement | null = null
  let frameId: number | null = null
  let leaveTimer: ReturnType<typeof setTimeout> | null = null
  let settleTimer: ReturnType<typeof setTimeout> | null = null
  let dragImageElement: HTMLElement | null = null

  /** 让位过渡在拖拽中与松手归位时都要生效。 */
  const ghostTransitionActive = computed(() => active.value || settling.value)

  const resolveRowsTop = () => rowsRoot.value?.getBoundingClientRect().top ?? 0

  const positionGhost = () => {
    if (!ghostElement || !pointer) return
    const x = Math.round(pointer.x - grabOffset.x)
    const y = Math.round(pointer.y - grabOffset.y)
    ghostPosition = { x, y }
    ghostElement.style.transform = `translate3d(${x}px, ${y}px, 0)`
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

  const recomputeFromPointer = () => {
    if (!active.value) return
    if (edgeRawIndex !== undefined) {
      const next = resolveTargetIndex(edgeRawIndex, draggingIds, draggedIndexes, blockRows)
      if (insertIndex.value !== next) insertIndex.value = next
      return
    }
    if (!pointer || !pointerInside) {
      if (insertIndex.value !== null) insertIndex.value = null
      lastPointerRaw = undefined
      return
    }
    const rowsTop = resolveRowsTop()
    // 指针和列表都没动时结果不会变，只有自动滚动期间才需要重算。
    if (pointer.y === lastPointerY && rowsTop === lastRowsTop && lastPointerRaw !== undefined) {
      return
    }
    lastPointerY = pointer.y
    lastRowsTop = rowsTop
    const rawIndex = hitTestPointer(pointer.y, rowsTop, draggedIndexes, rowCount).insertIndex
    // 指针没跨过行边界时结果不会变，不必重跑整表吸附。
    if (rawIndex === lastPointerRaw) return
    lastPointerRaw = rawIndex
    insertIndex.value = resolveTargetIndex(rawIndex, draggingIds, draggedIndexes, blockRows)
  }

  const onFrame = () => {
    frameId = null
    if (!active.value) return
    // 边缘自动滚动期间指针不动，插入点也要跟着列表内容走。
    recomputeFromPointer()
    frameId = requestAnimationFrame(onFrame)
  }

  const onWindowDragOver = (event: DragEvent) => {
    if (!active.value) return
    pointer = { x: event.clientX, y: event.clientY }
    const root = rowsRoot.value
    const target = event.target
    pointerInside = !!root && target instanceof Node && root.contains(target)
    if (pointerInside) edgeRawIndex = undefined
    positionGhost()
    recomputeFromPointer()
  }

  const onWindowDragEnd = () => {
    clearRowGhostDrag()
  }

  const attachListeners = () => {
    window.addEventListener('dragover', onWindowDragOver, true)
    window.addEventListener('dragend', onWindowDragEnd, true)
    window.addEventListener('drop', onWindowDragEnd, true)
  }

  const detachListeners = () => {
    window.removeEventListener('dragover', onWindowDragOver, true)
    window.removeEventListener('dragend', onWindowDragEnd, true)
    window.removeEventListener('drop', onWindowDragEnd, true)
  }

  const removeLeavingElement = () => {
    if (leaveTimer) {
      clearTimeout(leaveTimer)
      leaveTimer = null
    }
    leavingElement?.remove()
    leavingElement = null
  }

  const removeGhostElement = (animated: boolean) => {
    const element = ghostElement
    ghostElement = null
    // 注意：这里不能清掉正在淡出的卡片。松手后紧跟的 dragend 会再走一遍清理，
    // 把落位动画掐掉。旧卡片只在开始下一次拖拽时由 startRowGhostDrag 清掉。
    if (!element) return
    if (!animated) {
      element.remove()
      return
    }
    element.classList.add('is-leaving')
    leavingElement = element
    leaveTimer = setTimeout(() => {
      leaveTimer = null
      leavingElement?.remove()
      leavingElement = null
    }, LEAVE_ANIMATION_MS)
  }

  const buildGhostElement = (
    grabbedKey: string,
    itemIds: readonly string[],
    sourceRowElement: HTMLElement | null,
    rowKeys: readonly string[]
  ) => {
    const orderOf = new Map<string, number>()
    rowKeys.forEach((key, index) => {
      if (!orderOf.has(key)) orderOf.set(key, index)
    })

    const candidates: { element: HTMLElement; order: number; grabbed: boolean }[] = []
    const seen = new Set<HTMLElement>()
    for (const itemId of itemIds) {
      const element = findRowElement(rowsRoot.value, itemId)
      if (!element || seen.has(element)) continue
      seen.add(element)
      candidates.push({
        element,
        order: orderOf.get(itemId) ?? Number.MAX_SAFE_INTEGER,
        grabbed: itemId === grabbedKey
      })
    }

    // 被抓的那一行必须排在最上面；它没渲染出来时退回到事件源行。
    const front =
      candidates.find((entry) => entry.grabbed) ??
      (sourceRowElement ? { element: sourceRowElement, order: -1, grabbed: true } : null)
    if (!front) return null

    const rest = candidates
      .filter((entry) => entry.element !== front.element)
      .sort((a, b) => a.order - b.order)
      .map((entry) => entry.element)
    const stack = [front.element, ...rest].slice(0, MAX_STACKED_CARDS)

    const rowRect = stack[0].getBoundingClientRect()
    const visibleWidth = viewportElement.value?.clientWidth || rowRect.width
    const clipWidth = Math.max(0, Math.min(rowRect.width, visibleWidth))
    const stackExtra = (stack.length - 1) * STACK_OFFSET_PX
    const ghost = document.createElement('div')
    ghost.className = 'song-ghost-drag'

    const viewport = document.createElement('div')
    viewport.className = 'song-ghost-drag__viewport'
    viewport.style.width = `${clipWidth + stackExtra}px`
    viewport.style.height = `${rowRect.height + stackExtra}px`

    const horizontalOffset = Math.max(0, scrollLeft.value || 0)
    stack.forEach((rowElement, depth) => {
      const layer = document.createElement('div')
      layer.className = 'song-ghost-drag__layer'
      // 越靠后的卡片越往右下错开、层级越低，最上面始终是被抓的那一行。
      layer.style.transform = `translate(${depth * STACK_OFFSET_PX}px, ${depth * STACK_OFFSET_PX}px)`
      layer.style.zIndex = String(stack.length - depth)
      layer.style.width = `${clipWidth}px`
      layer.style.height = `${rowRect.height}px`
      const card = cloneRowCard(rowElement)
      card.style.width = `${rowRect.width}px`
      card.style.transform = `translateX(${-horizontalOffset}px)`
      layer.appendChild(card)
      viewport.appendChild(layer)
    })
    ghost.appendChild(viewport)

    if (itemIds.length > 1) {
      const badge = document.createElement('div')
      badge.className = 'song-ghost-drag__badge'
      badge.textContent = options.countLabel(itemIds.length)
      ghost.appendChild(badge)
    }

    document.body.appendChild(ghost)
    return { ghost, rowRect }
  }

  const startRowGhostDrag = (
    event: { clientX: number; clientY: number },
    payload: { itemIds: string[]; grabbedKey: string; sourceRowElement: HTMLElement | null }
  ) => {
    const itemIds = payload.itemIds.filter(Boolean)
    if (!itemIds.length) return
    // 上一次拖拽还在淡出的卡片必须立刻清掉，否则两张卡片会短暂叠在一起。
    removeLeavingElement()
    const rowKeys = options.resolveRowKeys()
    const indexes = resolveDraggedIndexes(rowKeys, itemIds)
    if (!indexes.length) return

    // 必须先克隆卡片再动任何响应式状态：空槽样式会把行内容置成透明。
    const built = buildGhostElement(payload.grabbedKey, itemIds, payload.sourceRowElement, rowKeys)
    // 卡片建不起来（行都不在视口、DJ 列表没有 rowKey）时不启用幽灵，退回普通拖拽。
    if (!built) return

    draggingIds = [...itemIds]
    draggedIndexes = indexes
    rowCount = rowKeys.length
    blockRows = options.resolveBlockRows()
    edgeRawIndex = undefined
    lastPointerRaw = undefined
    lastPointerY = undefined
    lastRowsTop = undefined
    gapHeight.value = resolveGhostGapHeight(indexes.length, rowHeight.value)
    draggedKeys.value = new Set(itemIds)
    pointer = { x: event.clientX, y: event.clientY }
    pointerInside = false

    const { ghost, rowRect } = built
    ghostElement = ghost
    grabOffset = {
      x: Math.max(0, Math.min(rowRect.width, event.clientX - rowRect.left)),
      y: Math.max(0, Math.min(rowRect.height, event.clientY - rowRect.top))
    }

    active.value = true
    insertIndex.value = null
    positionGhost()
    attachListeners()
    if (frameId === null) frameId = requestAnimationFrame(onFrame)
  }

  /** 指针落到列表上下边缘垫片时，由调用方直接指定插入点。 */
  const setRowGhostInsertIndex = (rawIndex: number | null) => {
    if (!active.value) return
    if (rawIndex === null) {
      edgeRawIndex = undefined
      insertIndex.value = null
      return
    }
    edgeRawIndex = rawIndex
    insertIndex.value = resolveTargetIndex(rawIndex, draggingIds, draggedIndexes, blockRows)
  }

  /**
   * 松手时的最终落点。幽灵已激活时与预览完全一致；
   * 幽灵没能建立起来时按当前列表重新算一次，保证重排不会失效。
   */
  const resolveReorderTargetIndex = (pointerY: number, itemIds: readonly string[]) => {
    const rowKeys = active.value ? null : options.resolveRowKeys()
    const rows = active.value ? blockRows : options.resolveBlockRows()
    const indexes = rowKeys ? resolveDraggedIndexes(rowKeys, itemIds) : draggedIndexes
    const count = rowKeys ? rowKeys.length : rowCount
    if (!indexes.length || count <= 0) return null
    const hit = hitTestPointer(pointerY, resolveRowsTop(), indexes, count)
    return resolveTargetIndex(hit.insertIndex, itemIds, indexes, rows)
  }

  /** 边缘垫片松手时的最终落点。 */
  const resolveEdgeTargetIndex = (rawIndex: number, itemIds: readonly string[]) => {
    const rowKeys = active.value ? null : options.resolveRowKeys()
    const rows = active.value ? blockRows : options.resolveBlockRows()
    const indexes = rowKeys ? resolveDraggedIndexes(rowKeys, itemIds) : draggedIndexes
    return resolveTargetIndex(rawIndex, itemIds, indexes, rows)
  }

  /** 松手落位：卡片滑进缝隙再淡出，行带着过渡归位。 */
  const commitRowGhostDrop = (targetIndex: number | null) => {
    const element = ghostElement
    if (element && targetIndex !== null) {
      const targetY = Math.round(resolveRowsTop() + targetIndex * rowHeight.value)
      element.style.transition = `transform ${SETTLE_ANIMATION_MS}ms cubic-bezier(0.2, 0, 0, 1), opacity ${LEAVE_ANIMATION_MS}ms ease-out`
      element.style.transform = `translate3d(${ghostPosition.x}px, ${targetY}px, 0)`
    }
    clearRowGhostDrag()
  }

  const clearRowGhostDrag = () => {
    if (!active.value && !ghostElement && !settling.value) return
    active.value = false
    insertIndex.value = null
    gapHeight.value = 0
    draggedKeys.value = new Set()
    draggingIds = []
    draggedIndexes = []
    blockRows = []
    rowCount = 0
    edgeRawIndex = undefined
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
    // 让位过渡多保留一会儿，行才能平滑归位。
    settling.value = true
    if (settleTimer) clearTimeout(settleTimer)
    settleTimer = setTimeout(() => {
      settleTimer = null
      settling.value = false
    }, SETTLE_ANIMATION_MS)
    removeGhostElement(true)
  }

  /** 原生拖拽把系统拖影换成透明像素，幽灵卡片由我们自己跟随指针。 */
  const hideNativeDragImage = (event: DragEvent) => {
    const dataTransfer = event.dataTransfer
    if (!dataTransfer || typeof dataTransfer.setDragImage !== 'function') return
    if (!dragImageElement) {
      const element = document.createElement('div')
      element.className = 'song-ghost-drag-image'
      document.body.appendChild(element)
      dragImageElement = element
    }
    try {
      dataTransfer.setDragImage(dragImageElement, 0, 0)
    } catch {
      // 合成 DataTransfer 不在系统拖拽会话里，忽略即可。
    }
  }

  const isGhostSlotRow = (rowKey: string) => active.value && draggedKeys.value.has(rowKey)

  const resolveRowTransform = (index: number) => {
    if (!active.value) return undefined
    const shift = resolveGhostRowShift({
      index,
      insertIndex: insertIndex.value,
      gapHeight: gapHeight.value
    })
    return shift > 0 ? `translateY(${shift}px)` : undefined
  }

  onUnmounted(() => {
    if (frameId !== null) cancelAnimationFrame(frameId)
    frameId = null
    if (settleTimer) clearTimeout(settleTimer)
    settleTimer = null
    detachListeners()
    removeGhostElement(false)
    removeLeavingElement()
    dragImageElement?.remove()
    dragImageElement = null
  })

  return {
    ghostTransitionActive,
    isGhostSlotRow,
    resolveRowTransform,
    startRowGhostDrag,
    setRowGhostInsertIndex,
    resolveReorderTargetIndex,
    resolveEdgeTargetIndex,
    commitRowGhostDrop,
    clearRowGhostDrag,
    hideNativeDragImage
  }
}
