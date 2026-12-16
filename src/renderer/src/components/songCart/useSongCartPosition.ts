import { onBeforeUnmount, onMounted, ref } from 'vue'

const STORAGE_KEY = 'frkb:song-cart:ui:v1'
const EDGE_MARGIN = 14
const TOP_SAFE = 48
const BOTTOM_SAFE = 42
const BALL_SIZE = 42
const PANEL_WIDTH = 496
const PANEL_MIN_HEIGHT = 220
const PANEL_MAX_HEIGHT = 438

type PersistedCartUi = {
  expanded: boolean
  ballX: number
  ballY: number
  panelX: number
  panelY: number
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(Math.max(min, max), value))

const viewportWidth = () => (typeof window === 'undefined' ? 1280 : window.innerWidth)
const viewportHeight = () => (typeof window === 'undefined' ? 760 : window.innerHeight)

const defaultPositions = (): PersistedCartUi => {
  const vw = viewportWidth()
  const vh = viewportHeight()
  return {
    expanded: false,
    ballX: vw - BALL_SIZE - EDGE_MARGIN,
    ballY: vh - BALL_SIZE - 88,
    panelX: vw - PANEL_WIDTH - EDGE_MARGIN,
    panelY: Math.max(TOP_SAFE, vh - PANEL_MAX_HEIGHT - 88)
  }
}

const readPersisted = (): PersistedCartUi => {
  const fallback = defaultPositions()
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<PersistedCartUi>
    return {
      expanded: parsed.expanded === true,
      ballX: Number.isFinite(Number(parsed.ballX)) ? Number(parsed.ballX) : fallback.ballX,
      ballY: Number.isFinite(Number(parsed.ballY)) ? Number(parsed.ballY) : fallback.ballY,
      panelX: Number.isFinite(Number(parsed.panelX)) ? Number(parsed.panelX) : fallback.panelX,
      panelY: Number.isFinite(Number(parsed.panelY)) ? Number(parsed.panelY) : fallback.panelY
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

  let draggingTarget: 'ball' | 'panel' | null = null
  let dragStartX = 0
  let dragStartY = 0
  let originX = 0
  let originY = 0
  let didDragMove = false
  let ballDockSide: 'left' | 'right' =
    ballX.value + BALL_SIZE / 2 < viewportWidth() / 2 ? 'left' : 'right'

  const hasUsableViewport = () => {
    const vw = viewportWidth()
    const vh = viewportHeight()
    return vw >= BALL_SIZE + 2 * EDGE_MARGIN && vh >= TOP_SAFE + BOTTOM_SAFE + BALL_SIZE
  }

  const computePanelWidth = (vw: number) =>
    Math.min(PANEL_WIDTH, Math.max(240, vw - 2 * EDGE_MARGIN))

  const clampPositions = () => {
    if (!hasUsableViewport()) return
    const vw = viewportWidth()
    const vh = viewportHeight()
    ballX.value = Math.round(clamp(ballX.value, EDGE_MARGIN, vw - BALL_SIZE - EDGE_MARGIN))
    ballY.value = Math.round(clamp(ballY.value, TOP_SAFE, vh - BALL_SIZE - BOTTOM_SAFE))
    panelWidth.value = computePanelWidth(vw)
    panelX.value = Math.round(clamp(panelX.value, EDGE_MARGIN, vw - panelWidth.value - EDGE_MARGIN))
    panelY.value = Math.round(clamp(panelY.value, TOP_SAFE, vh - PANEL_MIN_HEIGHT - BOTTOM_SAFE))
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
          panelY: panelY.value
        } satisfies PersistedCartUi)
      )
    } catch {}
  }

  const snapBallToEdge = (recomputeDockSide = false) => {
    if (!hasUsableViewport()) return
    const vw = viewportWidth()
    if (recomputeDockSide) {
      ballDockSide = ballX.value + BALL_SIZE / 2 < vw / 2 ? 'left' : 'right'
    }
    ballX.value = ballDockSide === 'left' ? EDGE_MARGIN : vw - BALL_SIZE - EDGE_MARGIN
    clampPositions()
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
        panelX.value = ballDockSide === 'left' ? EDGE_MARGIN : vw - panelWidth.value - EDGE_MARGIN
        panelY.value = clamp(
          ballY.value - PANEL_MAX_HEIGHT + BALL_SIZE,
          TOP_SAFE,
          vh - PANEL_MIN_HEIGHT - BOTTOM_SAFE
        )
        clampPositions()
      }
    } else {
      snapBallToEdge(false)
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
        snapBallToEdge(true)
        persist()
      } else if (!cancelled) {
        toggleExpanded(true)
      }
      return
    }
    if (moved) persist()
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
    clampPositions()
    snapBallToEdge(false)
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
