import { computed, onUnmounted, ref, type Ref } from 'vue'

/**
 * 自动排歌 dialog 的幽灵拖拽：被拖的行变成跟随指针的叠卡，原位留虚线空槽，
 * 插入点下方的行整体下移让开缝隙。
 *
 * dialog 的行高不固定（非虚拟时按内容撑开，还有提示行和虚拟垫片），
 * 所以命中测试直接量渲染出来的行，不假设固定行高。
 */

type GhostPointer = { x: number; y: number }

/** 吸附后的落点：缝隙开在第几行之前，以及换算回曲目序号后的插入点。 */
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

const MAX_STACKED_CARDS = 3
const STACK_OFFSET_PX = 6
const LEAVE_ANIMATION_MS = 140
/** 松手后让位过渡多留一会儿，行才能平滑归位而不是瞬移。 */
const SETTLE_ANIMATION_MS = 180
const FALLBACK_ROW_HEIGHT = 48

const escapeKey = (key: string) =>
  typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(key) : key

const copyScopeAttributes = (from: Element | null, to: Element) => {
  if (!from) return
  for (const name of from.getAttributeNames()) {
    if (name.startsWith('data-v-')) to.setAttribute(name, from.getAttribute(name) || '')
  }
}

/** 克隆行做卡片；表格结构要一起搬，否则单元格列宽会散掉。 */
const cloneRowCard = (rowElement: HTMLElement) => {
  const sourceTable = rowElement.closest('table')
  const table = document.createElement('table')
  copyScopeAttributes(rowElement, table)
  if (sourceTable) {
    for (const name of sourceTable.classList) table.classList.add(name)
    table.setAttribute('style', sourceTable.getAttribute('style') || '')
    const colgroup = sourceTable.querySelector('colgroup')
    if (colgroup) table.appendChild(colgroup.cloneNode(true))
  }
  const body = document.createElement('tbody')
  const row = rowElement.cloneNode(true) as HTMLElement
  row.removeAttribute('id')
  row.removeAttribute('draggable')
  row.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))
  body.appendChild(row)
  table.appendChild(body)
  return table
}

export function useSetOrderGhostDrag(options: SetOrderGhostDragOptions) {
  const { rowsRoot, viewportElement } = options

  const active = ref(false)
  /** 松手后仍需保留让位过渡的一小段时间。 */
  const settling = ref(false)
  const insertRowIndex = ref<number | null>(null)
  const gapHeight = ref(0)
  const draggedKeys = ref<Set<string>>(new Set())

  let movingIds: string[] = []
  let target: SetOrderGhostTarget | null = null
  let pointer: GhostPointer | null = null
  let grabOffset: GhostPointer = { x: 0, y: 0 }
  let ghostPosition: GhostPointer = { x: 0, y: 0 }
  let ghostElement: HTMLElement | null = null
  let leavingElement: HTMLElement | null = null
  let leaveTimer: ReturnType<typeof setTimeout> | null = null
  let settleTimer: ReturnType<typeof setTimeout> | null = null
  let dragImageElement: HTMLElement | null = null

  const ghostTransitionActive = computed(() => active.value || settling.value)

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

  const positionGhost = () => {
    if (!ghostElement || !pointer) return
    const x = Math.round(pointer.x - grabOffset.x)
    const y = Math.round(pointer.y - grabOffset.y)
    ghostPosition = { x, y }
    ghostElement.style.transform = `translate3d(${x}px, ${y}px, 0)`
  }

  /** 命中测试只用原始行几何，让位位移不参与，否则会形成抖动回路。 */
  const hitTestRow = (pointerY: number): number | null => {
    const rows = renderedRows()
    if (!rows.length) return null
    const first = rows[0]!
    if (pointerY < first.element.getBoundingClientRect().top) return first.index
    for (const row of rows) {
      const rect = row.element.getBoundingClientRect()
      if (pointerY < rect.bottom)
        return pointerY < rect.top + rect.height / 2 ? row.index : row.index + 1
    }
    return rows[rows.length - 1]!.index + 1
  }

  const recomputeFromPointer = () => {
    if (!active.value) return
    const rawRowIndex = pointer ? hitTestRow(pointer.y) : null
    const next = options.resolveTarget(rawRowIndex, movingIds)
    target = next
    insertRowIndex.value = next ? next.insertRowIndex : null
  }

  const onWindowDragOver = (event: DragEvent) => {
    if (!active.value) return
    // 不 preventDefault 就没有 drop 事件。
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    pointer = { x: event.clientX, y: event.clientY }
    positionGhost()
    recomputeFromPointer()
  }

  const onWindowDrop = (event: DragEvent) => {
    if (!active.value) return
    event.preventDefault()
    pointer = { x: event.clientX, y: event.clientY }
    recomputeFromPointer()
    const finalTarget = target
    commitGhostDrop(finalTarget)
    options.onDrop(finalTarget)
  }

  const onWindowDragEnd = () => {
    clearGhostDrag()
  }

  const attachListeners = () => {
    window.addEventListener('dragover', onWindowDragOver, true)
    window.addEventListener('drop', onWindowDrop, true)
    window.addEventListener('dragend', onWindowDragEnd, true)
  }

  const detachListeners = () => {
    window.removeEventListener('dragover', onWindowDragOver, true)
    window.removeEventListener('drop', onWindowDrop, true)
    window.removeEventListener('dragend', onWindowDragEnd, true)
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

  const measureDraggedHeight = (keys: readonly string[]) =>
    keys.reduce((sum, key) => {
      const rect = findRowElement(key)?.getBoundingClientRect()
      return sum + (rect?.height || FALLBACK_ROW_HEIGHT)
    }, 0)

  const buildGhostElement = (
    grabbedKey: string,
    keys: readonly string[],
    source: HTMLElement | null
  ) => {
    const orderOf = new Map<string, number>()
    options.resolveRowKeys().forEach((key, index) => {
      if (!orderOf.has(key)) orderOf.set(key, index)
    })

    const candidates: { element: HTMLElement; order: number; grabbed: boolean }[] = []
    const seen = new Set<HTMLElement>()
    for (const key of keys) {
      const element = findRowElement(key)
      if (!element || seen.has(element)) continue
      seen.add(element)
      candidates.push({
        element,
        order: orderOf.get(key) ?? Number.MAX_SAFE_INTEGER,
        grabbed: key === grabbedKey
      })
    }

    const front =
      candidates.find((entry) => entry.grabbed) ??
      (source ? { element: source, order: -1, grabbed: true } : null)
    if (!front) return null

    const rest = candidates
      .filter((entry) => entry.element !== front.element)
      .sort((a, b) => a.order - b.order)
      .map((entry) => entry.element)
    const stack = [front.element, ...rest].slice(0, MAX_STACKED_CARDS)

    const rowRect = stack[0]!.getBoundingClientRect()
    const visibleWidth = viewportElement.value?.clientWidth || rowRect.width
    const clipWidth = Math.max(0, Math.min(rowRect.width, visibleWidth))
    const stackExtra = (stack.length - 1) * STACK_OFFSET_PX
    const ghost = document.createElement('div')
    ghost.className = 'song-ghost-drag'

    const viewport = document.createElement('div')
    viewport.className = 'song-ghost-drag__viewport'
    viewport.style.width = `${clipWidth + stackExtra}px`
    viewport.style.height = `${rowRect.height + stackExtra}px`

    stack.forEach((rowElement, depth) => {
      const layer = document.createElement('div')
      layer.className = 'song-ghost-drag__layer'
      layer.style.transform = `translate(${depth * STACK_OFFSET_PX}px, ${depth * STACK_OFFSET_PX}px)`
      layer.style.zIndex = String(stack.length - depth)
      layer.style.width = `${clipWidth}px`
      layer.style.height = `${rowRect.height}px`
      const card = cloneRowCard(rowElement)
      card.style.width = `${rowRect.width}px`
      card.style.minWidth = '0'
      layer.appendChild(card)
      viewport.appendChild(layer)
    })
    ghost.appendChild(viewport)

    if (keys.length > 1) {
      const badge = document.createElement('div')
      badge.className = 'song-ghost-drag__badge'
      badge.textContent = options.countLabel(keys.length)
      ghost.appendChild(badge)
    }

    document.body.appendChild(ghost)
    return { ghost, rowRect }
  }

  const startGhostDrag = (
    event: { clientX: number; clientY: number },
    payload: { itemIds: string[]; grabbedKey: string; sourceRowElement: HTMLElement | null }
  ) => {
    const itemIds = payload.itemIds.filter(Boolean)
    if (!itemIds.length) return
    // 上一次拖拽还在淡出的卡片必须立刻清掉，否则两张卡片会短暂叠在一起。
    removeLeavingElement()
    const rowKeys = options.resolveRowKeys()
    if (!itemIds.some((id) => rowKeys.includes(id))) return

    // 必须先克隆卡片再动任何响应式状态：空槽样式会把行内容藏起来。
    const built = buildGhostElement(payload.grabbedKey, itemIds, payload.sourceRowElement)
    if (!built) return

    movingIds = [...itemIds]
    gapHeight.value = measureDraggedHeight(itemIds)
    draggedKeys.value = new Set(itemIds)
    pointer = { x: event.clientX, y: event.clientY }
    target = null

    const { ghost, rowRect } = built
    ghostElement = ghost
    grabOffset = {
      x: Math.max(0, Math.min(rowRect.width, event.clientX - rowRect.left)),
      y: Math.max(0, Math.min(rowRect.height, event.clientY - rowRect.top))
    }

    active.value = true
    insertRowIndex.value = null
    positionGhost()
    attachListeners()
  }

  const resolveRowTop = (rowIndex: number) => {
    const row = renderedRows().find((entry) => entry.index === rowIndex)
    return row ? row.element.getBoundingClientRect().top : null
  }

  /** 松手落位：卡片滑进缝隙再淡出，行带着过渡归位。 */
  const commitGhostDrop = (finalTarget: SetOrderGhostTarget | null) => {
    const element = ghostElement
    if (element && finalTarget) {
      const targetY = resolveRowTop(finalTarget.insertRowIndex)
      if (targetY !== null) {
        element.style.transition = `transform ${SETTLE_ANIMATION_MS}ms cubic-bezier(0.2, 0, 0, 1), opacity ${LEAVE_ANIMATION_MS}ms ease-out`
        element.style.transform = `translate3d(${ghostPosition.x}px, ${Math.round(targetY)}px, 0)`
      }
    }
    clearGhostDrag()
  }

  const clearGhostDrag = () => {
    if (!active.value && !ghostElement && !settling.value) return
    active.value = false
    insertRowIndex.value = null
    gapHeight.value = 0
    draggedKeys.value = new Set()
    movingIds = []
    target = null
    pointer = null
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

  const resolveRowTransform = (rowIndex: number) => {
    if (!active.value || insertRowIndex.value === null || gapHeight.value <= 0) return undefined
    return rowIndex >= insertRowIndex.value ? `translateY(${gapHeight.value}px)` : undefined
  }

  onUnmounted(() => {
    detachListeners()
    if (settleTimer) clearTimeout(settleTimer)
    settleTimer = null
    removeGhostElement(false)
    removeLeavingElement()
    dragImageElement?.remove()
    dragImageElement = null
  })

  return {
    ghostTransitionActive,
    isGhostSlotRow,
    resolveRowTransform,
    startGhostDrag,
    clearGhostDrag,
    hideNativeDragImage
  }
}
