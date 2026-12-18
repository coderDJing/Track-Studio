import { onBeforeUnmount, onMounted, ref } from 'vue'

const STORAGE_KEY = 'frkb:song-cart:ui:v1'
export const EDGE_MARGIN = 14
export const TOP_SAFE = 48
export const BOTTOM_SAFE = 42
export const SNAP_THRESHOLD = 20
export const BALL_SIZE = 42
export const PANEL_WIDTH = 496
export const PANEL_MIN_HEIGHT = 220
export const PANEL_MAX_HEIGHT = 438

export type EdgeAnchorX = 'left' | 'right' | null
export type EdgeAnchorY = 'top' | 'bottom' | null
export type EdgeAnchor = { x: EdgeAnchorX; y: EdgeAnchorY }

export type PositionBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

type PersistedCartUi = {
  expanded: boolean
  ballX: number
  ballY: number
  panelX: number
  panelY: number
  ballAnchor?: EdgeAnchor
  panelAnchor?: EdgeAnchor
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(Math.max(min, max), value))

const viewportWidth = () => (typeof window === 'undefined' ? 1280 : window.innerWidth)
const viewportHeight = () => (typeof window === 'undefined' ? 760 : window.innerHeight)

const computePanelWidth = (vw: number) => Math.min(PANEL_WIDTH, Math.max(240, vw - 2 * EDGE_MARGIN))

export const getBallBounds = (vw: number, vh: number): PositionBounds => ({
  minX: EDGE_MARGIN,
  maxX: Math.max(EDGE_MARGIN, vw - BALL_SIZE - EDGE_MARGIN),
  minY: TOP_SAFE,
  maxY: Math.max(TOP_SAFE, vh - BALL_SIZE - BOTTOM_SAFE)
})

export const getPanelBounds = (vw: number, vh: number, width: number): PositionBounds => ({
  minX: EDGE_MARGIN,
  maxX: Math.max(EDGE_MARGIN, vw - width - EDGE_MARGIN),
  minY: TOP_SAFE,
  maxY: Math.max(TOP_SAFE, vh - PANEL_MIN_HEIGHT - BOTTOM_SAFE)
})

const snapAxis = <TMin extends string, TMax extends string>(
  value: number,
  min: number,
  max: number,
  threshold: number,
  minName: TMin,
  maxName: TMax
): { coord: number; anchor: TMin | TMax | null } => {
  const clamped = clamp(value, min, max)
  const distMin = clamped - min
  const distMax = max - clamped
  const nearMin = distMin <= threshold
  const nearMax = distMax <= threshold
  if (nearMin && (!nearMax || distMin <= distMax)) {
    return { coord: Math.round(min), anchor: minName }
  }
  if (nearMax) {
    return { coord: Math.round(max), anchor: maxName }
  }
  return { coord: Math.round(clamped), anchor: null }
}

/**
 * 局部轻磁吸：仅在靠近安全边界 `threshold` 像素内时齐边吸附并记录贴边锚点；
 * 放在中间自由区域时保持原地不动且不设锚点。
 */
export function applyMagneticEdgeSnap(
  x: number,
  y: number,
  bounds: PositionBounds,
  threshold = SNAP_THRESHOLD
): { x: number; y: number; anchor: EdgeAnchor } {
  const snappedX = snapAxis(x, bounds.minX, bounds.maxX, threshold, 'left', 'right')
  const snappedY = snapAxis(y, bounds.minY, bounds.maxY, threshold, 'top', 'bottom')
  return {
    x: snappedX.coord,
    y: snappedY.coord,
    anchor: { x: snappedX.anchor, y: snappedY.anchor }
  }
}

/**
 * 窗口尺寸变化时：若元素带有贴边锚点则跟随对应安全边；否则仅做防出界 clamp。
 */
export function applyAnchorOnResize(
  x: number,
  y: number,
  anchor: EdgeAnchor,
  bounds: PositionBounds
): { x: number; y: number } {
  const nextX =
    anchor.x === 'left'
      ? bounds.minX
      : anchor.x === 'right'
        ? bounds.maxX
        : clamp(x, bounds.minX, bounds.maxX)
  const nextY =
    anchor.y === 'top'
      ? bounds.minY
      : anchor.y === 'bottom'
        ? bounds.maxY
        : clamp(y, bounds.minY, bounds.maxY)
  return { x: Math.round(nextX), y: Math.round(nextY) }
}

const inferExactEdgeAnchor = (x: number, y: number, bounds: PositionBounds): EdgeAnchor => ({
  x: Math.abs(x - bounds.minX) <= 1 ? 'left' : Math.abs(x - bounds.maxX) <= 1 ? 'right' : null,
  y: Math.abs(y - bounds.minY) <= 1 ? 'top' : Math.abs(y - bounds.maxY) <= 1 ? 'bottom' : null
})

const parseAnchor = (raw: unknown): EdgeAnchor | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const x: EdgeAnchorX = obj.x === 'left' || obj.x === 'right' ? obj.x : null
  const y: EdgeAnchorY = obj.y === 'top' || obj.y === 'bottom' ? obj.y : null
  return { x, y }
}

const defaultPositions = (): PersistedCartUi => {
  const vw = viewportWidth()
  const vh = viewportHeight()
  return {
    expanded: false,
    ballX: vw - BALL_SIZE - EDGE_MARGIN,
    ballY: vh - BALL_SIZE - 88,
    panelX: vw - PANEL_WIDTH - EDGE_MARGIN,
    panelY: Math.max(TOP_SAFE, vh - PANEL_MAX_HEIGHT - 88),
    ballAnchor: { x: 'right', y: null },
    panelAnchor: { x: 'right', y: null }
  }
}

const readPersisted = (): PersistedCartUi => {
  const fallback = defaultPositions()
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<PersistedCartUi>
    const vw = viewportWidth()
    const vh = viewportHeight()
    const ballX = Number.isFinite(Number(parsed.ballX)) ? Number(parsed.ballX) : fallback.ballX
    const ballY = Number.isFinite(Number(parsed.ballY)) ? Number(parsed.ballY) : fallback.ballY
    const panelX = Number.isFinite(Number(parsed.panelX)) ? Number(parsed.panelX) : fallback.panelX
    const panelY = Number.isFinite(Number(parsed.panelY)) ? Number(parsed.panelY) : fallback.panelY
    const ballBounds = getBallBounds(vw, vh)
    const panelBounds = getPanelBounds(vw, vh, computePanelWidth(vw))
    return {
      expanded: parsed.expanded === true,
      ballX,
      ballY,
      panelX,
      panelY,
      ballAnchor: parseAnchor(parsed.ballAnchor) ?? inferExactEdgeAnchor(ballX, ballY, ballBounds),
      panelAnchor:
        parseAnchor(parsed.panelAnchor) ?? inferExactEdgeAnchor(panelX, panelY, panelBounds)
    }
  } catch {
    return fallback
  }
}

export function useSongCartPosition() {
  const initial = readPersisted()
  const expanded = ref(initial.expanded)
  const ballX = ref(initial.ballX)
  const ballY = ref(initial.ballY)
  const panelX = ref(initial.panelX)
  const panelY = ref(initial.panelY)
  const panelWidth = ref(PANEL_WIDTH)
  const moving = ref(false)

  let ballAnchor: EdgeAnchor = initial.ballAnchor ?? { x: null, y: null }
  let panelAnchor: EdgeAnchor = initial.panelAnchor ?? { x: null, y: null }
  let draggingTarget: 'ball' | 'panel' | null = null
  let dragStartX = 0
  let dragStartY = 0
  let originX = 0
  let originY = 0
  let didDragMove = false

  const hasUsableViewport = () => {
    const vw = viewportWidth()
    const vh = viewportHeight()
    return vw >= BALL_SIZE + 2 * EDGE_MARGIN && vh >= TOP_SAFE + BOTTOM_SAFE + BALL_SIZE
  }

  const clampPositions = () => {
    if (!hasUsableViewport()) return
    const vw = viewportWidth()
    const vh = viewportHeight()
    const ballBounds = getBallBounds(vw, vh)
    ballX.value = Math.round(clamp(ballX.value, ballBounds.minX, ballBounds.maxX))
    ballY.value = Math.round(clamp(ballY.value, ballBounds.minY, ballBounds.maxY))
    panelWidth.value = computePanelWidth(vw)
    const panelBounds = getPanelBounds(vw, vh, panelWidth.value)
    panelX.value = Math.round(clamp(panelX.value, panelBounds.minX, panelBounds.maxX))
    panelY.value = Math.round(clamp(panelY.value, panelBounds.minY, panelBounds.maxY))
  }

  const persist = () => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          expanded: expanded.value,
          ballX: ballX.value,
          ballY: ballY.value,
          panelX: panelX.value,
          panelY: panelY.value,
          ballAnchor,
          panelAnchor
        } satisfies PersistedCartUi)
      )
    } catch {}
  }

  const toggleExpanded = (next?: boolean) => {
    const target = typeof next === 'boolean' ? next : !expanded.value
    if (target === expanded.value) return
    expanded.value = target
    if (target) {
      if (hasUsableViewport()) {
        const vw = viewportWidth()
        const vh = viewportHeight()
        panelWidth.value = computePanelWidth(vw)
        const ballCenterX = ballX.value + BALL_SIZE / 2
        panelX.value =
          ballCenterX < vw / 2 ? ballX.value : ballX.value + BALL_SIZE - panelWidth.value
        panelY.value = clamp(
          ballY.value - PANEL_MAX_HEIGHT + BALL_SIZE,
          TOP_SAFE,
          vh - PANEL_MIN_HEIGHT - BOTTOM_SAFE
        )
        clampPositions()
        const panelBounds = getPanelBounds(vw, vh, panelWidth.value)
        panelAnchor = inferExactEdgeAnchor(panelX.value, panelY.value, panelBounds)
      }
    } else {
      clampPositions()
    }
    persist()
  }

  const onMouseMove = (event: MouseEvent) => {
    if (!draggingTarget) return
    if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
      stopMove(true)
      return
    }
    const dx = event.clientX - dragStartX
    const dy = event.clientY - dragStartY
    if (!didDragMove && Math.hypot(dx, dy) < 4) return
    didDragMove = true
    moving.value = true
    if (draggingTarget === 'ball') {
      ballX.value = originX + dx
      ballY.value = originY + dy
    } else {
      panelX.value = originX + dx
      panelY.value = originY + dy
    }
    clampPositions()
  }

  const onDragKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (draggingTarget === 'ball') {
      ballX.value = originX
      ballY.value = originY
    } else if (draggingTarget === 'panel') {
      panelX.value = originX
      panelY.value = originY
    }
    didDragMove = false
    stopMove(true)
  }

  const stopMove = (cancelled = false) => {
    if (!draggingTarget) return
    const target = draggingTarget
    const moved = didDragMove
    draggingTarget = null
    moving.value = false
    window.removeEventListener('mousemove', onMouseMove)
    window.removeEventListener('mouseup', onMouseUp)
    window.removeEventListener('blur', onWindowBlur)
    window.removeEventListener('keydown', onDragKeyDown, true)
    if (target === 'ball') {
      if (moved) {
        if (hasUsableViewport()) {
          const snapped = applyMagneticEdgeSnap(
            ballX.value,
            ballY.value,
            getBallBounds(viewportWidth(), viewportHeight())
          )
          ballX.value = snapped.x
          ballY.value = snapped.y
          ballAnchor = snapped.anchor
        }
        persist()
      } else if (!cancelled) {
        toggleExpanded(true)
      }
      return
    }
    if (moved) {
      if (hasUsableViewport()) {
        const vw = viewportWidth()
        const vh = viewportHeight()
        panelWidth.value = computePanelWidth(vw)
        const snapped = applyMagneticEdgeSnap(
          panelX.value,
          panelY.value,
          getPanelBounds(vw, vh, panelWidth.value)
        )
        panelX.value = snapped.x
        panelY.value = snapped.y
        panelAnchor = snapped.anchor
      }
      persist()
    }
  }

  const onMouseUp = () => stopMove(false)
  const onWindowBlur = () => stopMove(true)

  const startBallPointer = (event: MouseEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    draggingTarget = 'ball'
    didDragMove = false
    dragStartX = event.clientX
    dragStartY = event.clientY
    originX = ballX.value
    originY = ballY.value
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('keydown', onDragKeyDown, true)
  }

  const startPanelHeaderPointer = (event: MouseEvent) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button, input, label, [role="button"]')) return
    event.preventDefault()
    draggingTarget = 'panel'
    didDragMove = false
    dragStartX = event.clientX
    dragStartY = event.clientY
    originX = panelX.value
    originY = panelY.value
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('keydown', onDragKeyDown, true)
  }

  const handleResize = () => {
    if (!hasUsableViewport()) return
    const vw = viewportWidth()
    const vh = viewportHeight()
    const nextBall = applyAnchorOnResize(
      ballX.value,
      ballY.value,
      ballAnchor,
      getBallBounds(vw, vh)
    )
    ballX.value = nextBall.x
    ballY.value = nextBall.y

    panelWidth.value = computePanelWidth(vw)
    const nextPanel = applyAnchorOnResize(
      panelX.value,
      panelY.value,
      panelAnchor,
      getPanelBounds(vw, vh, panelWidth.value)
    )
    panelX.value = nextPanel.x
    panelY.value = nextPanel.y
  }

  onMounted(() => {
    clampPositions()
    window.addEventListener('resize', handleResize)
  })

  onBeforeUnmount(() => {
    draggingTarget = null
    moving.value = false
    window.removeEventListener('resize', handleResize)
    window.removeEventListener('mousemove', onMouseMove)
    window.removeEventListener('mouseup', onMouseUp)
    window.removeEventListener('blur', onWindowBlur)
    window.removeEventListener('keydown', onDragKeyDown, true)
  })

  return {
    expanded,
    ballX,
    ballY,
    panelX,
    panelY,
    panelWidth,
    panelMaxHeight: PANEL_MAX_HEIGHT,
    bottomSafe: BOTTOM_SAFE,
    moving,
    toggleExpanded,
    startBallPointer,
    startPanelHeaderPointer
  }
}
