import { ref } from 'vue'
import {
  clearFloatingGhost,
  hideNativeDragImage,
  startTreeFloatingGhost,
  type TreeGhostKind
} from '@renderer/utils/floatingDragGhost'

/**
 * 歌单树节点的浮动幽灵拖拽状态（主歌单树、Pioneer/外部 DJ 树、各类目标选择树共用）。
 * 同一时刻全局只有一个拖拽会话，正在被拖拽的源节点通过 treeGhostDraggingUuid 呈现温和降调状态。
 */

export const treeGhostDraggingUuid = ref('')

export type StartTreeGhostMeta = {
  title?: string
  kind?: TreeGhostKind
  countText?: string
}

let cleanupAttached = false

function onGlobalTreeDragFinish() {
  clearTreeGhostDrag()
}

function onGlobalTreeDragKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') clearTreeGhostDrag()
}

function onGlobalTreeDragPointerMove(event: PointerEvent) {
  if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
    clearTreeGhostDrag()
  }
}

function attachGlobalTreeCleanup() {
  if (cleanupAttached || typeof window === 'undefined') return
  cleanupAttached = true
  window.addEventListener('dragend', onGlobalTreeDragFinish, true)
  window.addEventListener('drop', onGlobalTreeDragFinish, true)
  window.addEventListener('blur', onGlobalTreeDragFinish)
  window.addEventListener('keydown', onGlobalTreeDragKeydown, true)
  window.addEventListener('pointermove', onGlobalTreeDragPointerMove, true)
}

function detachGlobalTreeCleanup() {
  if (!cleanupAttached || typeof window === 'undefined') return
  cleanupAttached = false
  window.removeEventListener('dragend', onGlobalTreeDragFinish, true)
  window.removeEventListener('drop', onGlobalTreeDragFinish, true)
  window.removeEventListener('blur', onGlobalTreeDragFinish)
  window.removeEventListener('keydown', onGlobalTreeDragKeydown, true)
  window.removeEventListener('pointermove', onGlobalTreeDragPointerMove, true)
}

function resolveKindFromType(nodeType?: string, isFolder?: boolean): TreeGhostKind {
  if (isFolder || nodeType === 'dir') return 'folder'
  if (nodeType === 'mixtapeList') return 'mixtape'
  if (nodeType === 'setList') return 'set'
  return 'playlist'
}

export function resolveTreeGhostKind(nodeType?: string, isFolder?: boolean): TreeGhostKind {
  return resolveKindFromType(nodeType, isFolder)
}

export function startTreeGhostDrag(
  event: { clientX: number; clientY: number },
  uuid: string,
  source: HTMLElement | null,
  meta?: StartTreeGhostMeta
) {
  const titleFromDom =
    source?.querySelector('.nameText')?.textContent ??
    source?.querySelector('.folder-name')?.textContent ??
    source?.textContent ??
    ''
  const countFromDom = source?.querySelector('.countBadge')?.textContent ?? ''

  const title = String(meta?.title ?? titleFromDom).trim() || 'Playlist'
  const countText = String(meta?.countText ?? countFromDom).trim()
  const kind = meta?.kind ?? 'playlist'

  startTreeFloatingGhost(event, {
    title,
    kind,
    countText: countText || undefined
  })

  treeGhostDraggingUuid.value = uuid
  attachGlobalTreeCleanup()
}

export function clearTreeGhostDrag() {
  if (!treeGhostDraggingUuid.value) {
    detachGlobalTreeCleanup()
    clearFloatingGhost(true)
    return
  }
  treeGhostDraggingUuid.value = ''
  detachGlobalTreeCleanup()
  clearFloatingGhost(true)
}

export function hideTreeDragImage(event: DragEvent) {
  hideNativeDragImage(event)
}
