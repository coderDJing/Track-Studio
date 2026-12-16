/**
 * 统一浮动拖拽幽灵卡片引擎（曲目拖拽 & 歌单树节点拖拽共用）。
 *
 * 设计要点：
 * 1. 必须在 dragstart 同步阶段调用 hideNativeDragImage，彻底屏蔽浏览器原生半透明宽条残影。
 * 2. 卡片锚定在指针右下方（+14, +12），绝不遮挡准星下的 2px 插入线或 23px 歌单树目标行。
 * 3. 多选曲目展示物理叠卡背板与高对比计数胶囊；投放目标为 copy 时动态浮现「+」角标。
 */

import { createHoverTreeAutoScroller } from './dragAutoScroll'

export type TreeGhostKind = 'folder' | 'playlist' | 'mixtape' | 'set'

export type TrackFloatingGhostOptions = {
  title: string
  artist?: string
  techText?: string
  count: number
  countLabel?: string
  sourceElement?: HTMLElement | null
}

export type TreeFloatingGhostOptions = {
  title: string
  kind?: TreeGhostKind
  countText?: string
}

type GhostPoint = { x: number; y: number }

const CURSOR_OFFSET_X = 14
const CURSOR_OFFSET_Y = 12
const VIEWPORT_PADDING = 8
const LEAVE_ANIMATION_MS = 130
const SVG_NS = 'http://www.w3.org/2000/svg'

let active = false
let ghostElement: HTMLElement | null = null
let modeBadgeElement: HTMLElement | null = null
let leavingElement: HTMLElement | null = null
let leaveTimer: ReturnType<typeof setTimeout> | null = null
let dragImageElement: HTMLElement | null = null
let pointer: GhostPoint | null = null
let measuredSize = { width: 220, height: 44 }
let hintElement: HTMLElement | null = null
const hoverTreeAutoScroller = createHoverTreeAutoScroller()

export type FloatingGhostHintTone = 'ok' | 'blocked'

export function extractFileBaseName(filePath: string | undefined | null): string {
  const raw = String(filePath || '').trim()
  if (!raw) return ''
  const normalized = raw.replace(/\\/g, '/')
  const lastSegment = normalized.split('/').pop() || raw
  const dotIndex = lastSegment.lastIndexOf('.')
  return dotIndex > 0 ? lastSegment.slice(0, dotIndex) : lastSegment
}

function createSvgIcon(paths: readonly string[], viewBox = '0 0 16 16'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('fill', 'none')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    path.setAttribute('stroke', 'currentColor')
    path.setAttribute('stroke-width', '1.4')
    path.setAttribute('stroke-linecap', 'round')
    path.setAttribute('stroke-linejoin', 'round')
    svg.appendChild(path)
  }
  return svg
}

function createVinylDiscSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('aria-hidden', 'true')

  const outer = document.createElementNS(SVG_NS, 'circle')
  outer.setAttribute('cx', '8')
  outer.setAttribute('cy', '8')
  outer.setAttribute('r', '6.2')
  outer.setAttribute('stroke', 'currentColor')
  outer.setAttribute('stroke-width', '1.35')

  const groove = document.createElementNS(SVG_NS, 'path')
  groove.setAttribute('d', 'M4.7 8a3.3 3.3 0 0 1 3.3-3.3')
  groove.setAttribute('stroke', 'currentColor')
  groove.setAttribute('stroke-width', '1.1')
  groove.setAttribute('stroke-linecap', 'round')
  groove.setAttribute('opacity', '0.65')

  const center = document.createElementNS(SVG_NS, 'circle')
  center.setAttribute('cx', '8')
  center.setAttribute('cy', '8')
  center.setAttribute('r', '1.55')
  center.setAttribute('fill', 'currentColor')

  svg.append(outer, groove, center)
  return svg
}

function createTreeKindSvg(kind: TreeGhostKind): SVGSVGElement {
  if (kind === 'folder') {
    return createSvgIcon([
      'M2 4.3C2 3.75 2.45 3.3 3 3.3h3.2l1.3 1.4H13c.55 0 1 .45 1 1v6c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1V4.3Z'
    ])
  }
  if (kind === 'mixtape') {
    return createSvgIcon([
      'M2.2 4.5h11.6a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H2.2a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z',
      'M5.1 8a1.3 1.3 0 1 0 0 .01',
      'M10.9 8a1.3 1.3 0 1 0 0 .01',
      'M6.4 8h3.2'
    ])
  }
  if (kind === 'set') {
    return createSvgIcon(['M2.5 4.2h11', 'M2.5 8h8.5', 'M2.5 11.8h11', 'M12.6 6.8l1.6 1.2-1.6 1.2'])
  }
  return createSvgIcon(['M2.8 4.2h10.4', 'M2.8 8h10.4', 'M2.8 11.8h6.8'])
}

function cloneCoverThumbFromRow(sourceElement: HTMLElement | null | undefined): HTMLElement | null {
  if (!sourceElement) return null
  const coverContainer =
    (sourceElement.querySelector('.cover-wrapper') as HTMLElement | null) || sourceElement
  const img = coverContainer.querySelector('img')
  if (img && img.complete && img.naturalWidth > 0 && img.currentSrc) {
    const clonedImg = document.createElement('img')
    clonedImg.src = img.currentSrc || img.src
    clonedImg.alt = ''
    clonedImg.draggable = false
    return clonedImg
  }
  const sourceCanvas = coverContainer.querySelector(
    '.cover-wrapper canvas'
  ) as HTMLCanvasElement | null
  if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    const canvas = document.createElement('canvas')
    canvas.width = sourceCanvas.width
    canvas.height = sourceCanvas.height
    const ctx = canvas.getContext('2d')
    if (ctx) {
      try {
        ctx.drawImage(sourceCanvas, 0, 0)
        return canvas
      } catch {
        return null
      }
    }
  }
  return null
}

function positionGhost() {
  if (!ghostElement || !pointer) return
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1920
  const vh = typeof window !== 'undefined' ? window.innerHeight : 1080
  const maxX = Math.max(VIEWPORT_PADDING, vw - measuredSize.width - VIEWPORT_PADDING)
  const maxY = Math.max(VIEWPORT_PADDING, vh - measuredSize.height - VIEWPORT_PADDING)
  const x = Math.round(Math.max(VIEWPORT_PADDING, Math.min(maxX, pointer.x + CURSOR_OFFSET_X)))
  const y = Math.round(Math.max(VIEWPORT_PADDING, Math.min(maxY, pointer.y + CURSOR_OFFSET_Y)))
  ghostElement.style.transform = `translate3d(${x}px, ${y}px, 0)`
}

function syncDropModeBadge(showCopy: boolean) {
  if (!modeBadgeElement) return
  const nextDisplay = showCopy ? '' : 'none'
  if (modeBadgeElement.style.display !== nextDisplay) {
    modeBadgeElement.style.display = nextDisplay
  }
}

function onWindowDragOver(event: DragEvent) {
  if (!active) return
  if (event.clientX !== 0 || event.clientY !== 0) {
    pointer = { x: event.clientX, y: event.clientY }
    hoverTreeAutoScroller.updatePointer(pointer)
    positionGhost()
  }
  queueMicrotask(() => {
    if (!active) return
    const isCopy = event.defaultPrevented && event.dataTransfer?.dropEffect === 'copy'
    syncDropModeBadge(isCopy)
  })
}

function onWindowDragFinish() {
  clearFloatingGhost(true)
}

function onWindowKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') clearFloatingGhost(true)
}

function onWindowPointerMove(event: PointerEvent) {
  if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
    clearFloatingGhost(true)
  }
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && document.hidden) clearFloatingGhost(true)
}

function attachListeners() {
  window.addEventListener('dragover', onWindowDragOver, true)
  window.addEventListener('dragend', onWindowDragFinish, true)
  window.addEventListener('drop', onWindowDragFinish, true)
  window.addEventListener('blur', onWindowDragFinish)
  window.addEventListener('keydown', onWindowKeyDown, true)
  window.addEventListener('pointermove', onWindowPointerMove, true)
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
}

function detachListeners() {
  window.removeEventListener('dragover', onWindowDragOver, true)
  window.removeEventListener('dragend', onWindowDragFinish, true)
  window.removeEventListener('drop', onWindowDragFinish, true)
  window.removeEventListener('blur', onWindowDragFinish)
  window.removeEventListener('keydown', onWindowKeyDown, true)
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}

function removeLeavingElement() {
  if (leaveTimer) {
    clearTimeout(leaveTimer)
    leaveTimer = null
  }
  leavingElement?.remove()
  leavingElement = null
}

function mountGhostElement(
  event: { clientX: number; clientY: number },
  shell: HTMLElement,
  modeBadge: HTMLElement | null
) {
  if (active || ghostElement) {
    detachListeners()
    ghostElement?.remove()
    ghostElement = null
  }
  removeLeavingElement()

  const ghost = document.createElement('div')
  ghost.className = 'song-ghost-drag'
  ghost.appendChild(shell)
  document.body.appendChild(ghost)
  hintElement = null

  const rect = ghost.getBoundingClientRect()
  measuredSize = {
    width: Math.max(120, Math.ceil(rect.width || 220)),
    height: Math.max(28, Math.ceil(rect.height || 44))
  }

  ghostElement = ghost
  modeBadgeElement = modeBadge
  pointer = { x: event.clientX, y: event.clientY }
  active = true
  positionGhost()
  hoverTreeAutoScroller.start(pointer)
  attachListeners()
  return ghost
}

function createBadgesContainer(countLabel: string | undefined): {
  badges: HTMLElement
  modeBadge: HTMLElement
} {
  const badges = document.createElement('div')
  badges.className = 'song-ghost-drag__badges'

  const modeBadge = document.createElement('span')
  modeBadge.className = 'song-ghost-drag__mode'
  modeBadge.textContent = '+'
  modeBadge.style.display = 'none'
  badges.appendChild(modeBadge)

  if (countLabel) {
    const countBadge = document.createElement('span')
    countBadge.className = 'song-ghost-drag__badge'
    countBadge.textContent = countLabel
    badges.appendChild(countBadge)
  }

  return { badges, modeBadge }
}

/** 曲目浮动拖拽幽灵卡片（支持单曲、多选物理叠卡、封面缩略图与 BPM/调性胶囊）。 */
export function startTrackFloatingGhost(
  event: { clientX: number; clientY: number },
  options: TrackFloatingGhostOptions
): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const count = Math.max(1, Math.round(options.count || 1))
  const shell = document.createElement('div')
  shell.className = 'song-ghost-drag__shell'

  if (count >= 3) {
    const plate2 = document.createElement('div')
    plate2.className = 'song-ghost-drag__plate song-ghost-drag__plate--2'
    shell.appendChild(plate2)
  }
  if (count >= 2) {
    const plate1 = document.createElement('div')
    plate1.className = 'song-ghost-drag__plate song-ghost-drag__plate--1'
    shell.appendChild(plate1)
  }

  const card = document.createElement('div')
  card.className = 'song-ghost-drag__card'

  const thumb = document.createElement('div')
  thumb.className = 'song-ghost-drag__thumb'
  const coverNode = cloneCoverThumbFromRow(options.sourceElement)
  thumb.appendChild(coverNode ?? createVinylDiscSvg())
  card.appendChild(thumb)

  const body = document.createElement('div')
  body.className = 'song-ghost-drag__body'

  const titleEl = document.createElement('div')
  titleEl.className = 'song-ghost-drag__title'
  titleEl.textContent = String(options.title || '').trim() || 'Track'
  body.appendChild(titleEl)

  const artistText = String(options.artist || '').trim()
  const techText = String(options.techText || '').trim()
  if (artistText || techText) {
    const sub = document.createElement('div')
    sub.className = 'song-ghost-drag__sub'
    if (artistText) {
      const artistEl = document.createElement('span')
      artistEl.className = 'song-ghost-drag__artist'
      artistEl.textContent = artistText
      sub.appendChild(artistEl)
    }
    if (techText) {
      const techEl = document.createElement('span')
      techEl.className = 'song-ghost-drag__tech'
      techEl.textContent = techText
      sub.appendChild(techEl)
    }
    body.appendChild(sub)
  }

  card.appendChild(body)
  shell.appendChild(card)

  const { badges, modeBadge } = createBadgesContainer(count > 1 ? options.countLabel : undefined)
  shell.appendChild(badges)

  return mountGhostElement(event, shell, modeBadge)
}

/** 歌单树 / 文件夹节点浮动拖拽幽灵卡片。 */
export function startTreeFloatingGhost(
  event: { clientX: number; clientY: number },
  options: TreeFloatingGhostOptions
): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const shell = document.createElement('div')
  shell.className = 'song-ghost-drag__shell'

  const card = document.createElement('div')
  card.className = 'song-ghost-drag__card song-ghost-drag__card--tree'

  const iconWrap = document.createElement('div')
  iconWrap.className = 'song-ghost-drag__tree-icon'
  iconWrap.appendChild(createTreeKindSvg(options.kind ?? 'playlist'))
  card.appendChild(iconWrap)

  const body = document.createElement('div')
  body.className = 'song-ghost-drag__body'
  const titleEl = document.createElement('div')
  titleEl.className = 'song-ghost-drag__title'
  titleEl.textContent = String(options.title || '').trim() || 'Playlist'
  body.appendChild(titleEl)
  card.appendChild(body)

  const countText = String(options.countText || '').trim()
  if (countText) {
    const countEl = document.createElement('span')
    countEl.className = 'song-ghost-drag__tree-count'
    countEl.textContent = countText
    card.appendChild(countEl)
  }

  shell.appendChild(card)
  const { badges, modeBadge } = createBadgesContainer(undefined)
  shell.appendChild(badges)

  return mountGhostElement(event, shell, modeBadge)
}

export function clearFloatingGhost(animated = true) {
  hoverTreeAutoScroller.stop()
  hintElement = null
  if (!active && !ghostElement) return
  active = false
  pointer = null
  modeBadgeElement = null
  detachListeners()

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

/**
 * 在浮动卡片下方显示「松手后会发生什么」的提示（购物车拖出时使用）。
 * 传入空文本则移除提示；文案不变时不重新测量，避免每次 dragover 都触发布局。
 */
export function setFloatingGhostHint(text: string, tone: FloatingGhostHintTone = 'ok') {
  if (!ghostElement) return
  const shell = ghostElement.firstElementChild
  if (!(shell instanceof HTMLElement)) return
  const normalized = String(text || '').trim()
  if (!normalized) {
    if (!hintElement) return
    hintElement.remove()
    hintElement = null
  } else {
    if (!hintElement || !hintElement.isConnected) {
      hintElement = document.createElement('div')
      hintElement.className = 'song-ghost-drag__hint'
      shell.appendChild(hintElement)
    }
    if (hintElement.textContent === normalized && hintElement.dataset.tone === tone) return
    hintElement.textContent = normalized
    hintElement.dataset.tone = tone
  }
  const rect = ghostElement.getBoundingClientRect()
  measuredSize = {
    width: Math.max(120, Math.ceil(rect.width || measuredSize.width)),
    height: Math.max(28, Math.ceil(rect.height || measuredSize.height))
  }
  positionGhost()
}

/** 同步替换浏览器原生拖拽快照为 1×1 透明元素，必须在 dragstart 同步栈内调用。 */
export function hideNativeDragImage(event: DragEvent) {
  if (typeof document === 'undefined') return
  const dataTransfer = event.dataTransfer
  if (!dataTransfer || typeof dataTransfer.setDragImage !== 'function') return
  if (!dragImageElement || !dragImageElement.isConnected) {
    const element = document.createElement('div')
    element.className = 'song-ghost-drag-image'
    document.body.appendChild(element)
    dragImageElement = element
  }
  try {
    dataTransfer.setDragImage(dragImageElement, 0, 0)
  } catch {
    // 合成 DataTransfer 不在系统拖拽会话内，忽略即可。
  }
}
