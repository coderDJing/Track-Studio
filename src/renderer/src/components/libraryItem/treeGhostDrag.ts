import { ref } from 'vue'

/**
 * 左侧歌单树的幽灵拖拽：被拖的节点变成跟随指针的卡片，原位留虚线空槽。
 * 整棵树共用一份状态，同一时刻只会有一次拖拽。
 */

const LEAVE_ANIMATION_MS = 140

/** 正在被拖走的节点 uuid，节点据此把自己画成空槽。 */
export const treeGhostDraggingUuid = ref('')

type GhostPointer = { x: number; y: number }

let active = false
let ghostElement: HTMLElement | null = null
let leavingElement: HTMLElement | null = null
let leaveTimer: ReturnType<typeof setTimeout> | null = null
let dragImageElement: HTMLElement | null = null
let pointer: GhostPointer | null = null
let grabOffset: GhostPointer = { x: 0, y: 0 }

const positionGhost = () => {
  if (!ghostElement || !pointer) return
  const x = Math.round(pointer.x - grabOffset.x)
  const y = Math.round(pointer.y - grabOffset.y)
  ghostElement.style.transform = `translate3d(${x}px, ${y}px, 0)`
}

const onWindowDragOver = (event: DragEvent) => {
  if (!active) return
  pointer = { x: event.clientX, y: event.clientY }
  positionGhost()
}

const onWindowDragEnd = () => {
  clearTreeGhostDrag()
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

export function startTreeGhostDrag(
  event: { clientX: number; clientY: number },
  uuid: string,
  source: HTMLElement | null
) {
  if (!source) return
  removeLeavingElement()
  const rect = source.getBoundingClientRect()
  const ghost = document.createElement('div')
  ghost.className = 'song-ghost-drag'
  const viewport = document.createElement('div')
  viewport.className = 'song-ghost-drag__viewport'
  viewport.style.width = `${rect.width}px`
  viewport.style.height = `${rect.height}px`
  const layer = document.createElement('div')
  layer.className = 'song-ghost-drag__layer'
  layer.style.width = `${rect.width}px`
  layer.style.height = `${rect.height}px`
  const card = source.cloneNode(true) as HTMLElement
  card.removeAttribute('id')
  card.removeAttribute('draggable')
  card.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))
  layer.appendChild(card)
  viewport.appendChild(layer)
  ghost.appendChild(viewport)
  document.body.appendChild(ghost)

  ghostElement = ghost
  pointer = { x: event.clientX, y: event.clientY }
  grabOffset = {
    x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
    y: Math.max(0, Math.min(rect.height, event.clientY - rect.top))
  }
  active = true
  treeGhostDraggingUuid.value = uuid
  positionGhost()
  attachListeners()
}

export function clearTreeGhostDrag() {
  if (!active && !ghostElement) return
  active = false
  pointer = null
  treeGhostDraggingUuid.value = ''
  detachListeners()
  removeGhostElement(true)
}

/** 原生拖拽把系统拖影换成透明像素，幽灵卡片由我们自己跟随指针。 */
export function hideTreeDragImage(event: DragEvent) {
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
