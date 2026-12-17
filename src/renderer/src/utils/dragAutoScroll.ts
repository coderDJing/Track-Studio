/**
 * 统一拖拽自动滚动引擎（列表内重排锁定滚动 + 歌单树/弹窗悬停边缘滚动）。
 *
 * 解决痛点：
 * 1. 自动识别吸顶表头（.songListHeader / thead），顶部触发区从「表头下沿」起算，不再被表头吃掉只剩几像素。
 * 2. 独立 requestAnimationFrame 帧率无关驱动（含亚像素累加），鼠标静止按住不动也能丝滑连续滚，无需来回晃鼠标。
 * 3. 双段速度曲线：外圈低速微调定位，越靠近边缘/拖上表头越快，且持续停留在深水区超过 220ms 后平滑提速至巡航档（100 行约 1 秒直达，回撤即刻减速精确定位）。
 */

export type DragScrollPoint = { x: number; y: number }

export type ComputeAutoScrollVelocityInput = {
  pointerY: number
  effectiveTop: number
  effectiveBottom: number
  edgeZonePx: number
  allowOvershoot: boolean
  holdDurationMs: number
}

export type AutoScrollStepMetrics = {
  direction: -1 | 0 | 1
  /** 0 = 未进入触发区；(0, 1] = 触发区内深度；(1, 1.35] = 越过表头/底边超调区 */
  penetration: number
  /** px / second（带正负号） */
  velocityPxPerSec: number
}

const MIN_SPEED_PX_PER_SEC = 110
const BASE_SPAN_PX_PER_SEC = 1520
const TURBO_DELAY_MS = 220
const TURBO_RAMP_MS = 950
const TURBO_MAX_MULTIPLIER = 2.75

/** 计算指定容器内部吸顶表头的可见高度（如 .songListHeader 或 thead）。 */
export function resolveStickyHeaderHeight(host: HTMLElement): number {
  const header =
    (host.querySelector('.songListHeader') as HTMLElement | null) ??
    (host.querySelector('thead') as HTMLElement | null)
  if (!header) return 0
  const hostRect = host.getBoundingClientRect()
  const headerRect = header.getBoundingClientRect()
  if (headerRect.height <= 0) return 0
  const overlap =
    Math.min(headerRect.bottom, hostRect.bottom) - Math.max(headerRect.top, hostRect.top)
  return overlap > 0 && headerRect.top <= hostRect.top + 6 ? overlap : 0
}

/** 根据可视区净高计算自适应边缘触发带高度（保证中间至少保留 ~50% 的静止安全区）。 */
export function resolveAdaptiveEdgeZonePx(
  visibleHeight: number,
  maxZonePx = 116,
  minZonePx = 48
): number {
  if (!(visibleHeight > 0)) return 0
  return Math.min(
    maxZonePx,
    Math.max(Math.min(minZonePx, visibleHeight * 0.35), visibleHeight * 0.24)
  )
}

/** 纯函数：计算当前指针在滚动区的穿透深度与瞬时目标速度（px/s）。 */
export function computeAutoScrollVelocity(
  input: ComputeAutoScrollVelocityInput
): AutoScrollStepMetrics {
  const { pointerY, effectiveTop, effectiveBottom, edgeZonePx, allowOvershoot, holdDurationMs } =
    input
  const visibleHeight = effectiveBottom - effectiveTop
  if (!(visibleHeight > 16) || !(edgeZonePx > 0)) {
    return { direction: 0, penetration: 0, velocityPxPerSec: 0 }
  }

  let direction: -1 | 0 | 1 = 0
  let rawPenetration = 0

  if (pointerY < effectiveTop + edgeZonePx) {
    if (!allowOvershoot && pointerY < effectiveTop - 8) {
      return { direction: 0, penetration: 0, velocityPxPerSec: 0 }
    }
    direction = -1
    rawPenetration = (effectiveTop + edgeZonePx - pointerY) / edgeZonePx
  } else if (pointerY > effectiveBottom - edgeZonePx) {
    if (!allowOvershoot && pointerY > effectiveBottom + 8) {
      return { direction: 0, penetration: 0, velocityPxPerSec: 0 }
    }
    direction = 1
    rawPenetration = (pointerY - (effectiveBottom - edgeZonePx)) / edgeZonePx
  }

  if (direction === 0 || rawPenetration <= 0) {
    return { direction: 0, penetration: 0, velocityPxPerSec: 0 }
  }

  const maxPenetration = allowOvershoot ? 1.35 : 1.0
  const penetration = Math.max(0.02, Math.min(maxPenetration, rawPenetration))

  // 空间曲线：外圈柔和（指数 1.75），靠近边缘或拉到表头上迅速拉升
  const spatialSpeed = MIN_SPEED_PX_PER_SEC + BASE_SPAN_PX_PER_SEC * Math.pow(penetration, 1.75)

  // 时间巡航加速：深水区（penetration >= 0.45）持续按住 220ms 后平滑升档至 2.75 倍
  let turboMultiplier = 1
  if (penetration >= 0.45 && holdDurationMs > TURBO_DELAY_MS) {
    const progress = Math.min(1, (holdDurationMs - TURBO_DELAY_MS) / TURBO_RAMP_MS)
    const eased = progress * (2 - progress)
    turboMultiplier = 1 + (TURBO_MAX_MULTIPLIER - 1) * eased
  }

  return {
    direction,
    penetration,
    velocityPxPerSec: direction * spatialSpeed * turboMultiplier
  }
}

function canScrollInDirection(host: HTMLElement, direction: -1 | 1): boolean {
  if (direction < 0) return host.scrollTop > 0.5
  const maxScrollTop = host.scrollHeight - host.clientHeight
  return maxScrollTop > 0.5 && host.scrollTop < maxScrollTop - 0.5
}

export type LockedDragAutoScrollOptions = {
  resolveHost: () => HTMLElement | null
  onScroll?: () => void
}

const VERTICAL_OVERSHOOT_PX = 96

const isPointerOverOtherScrollableContainer = (
  host: HTMLElement,
  point: DragScrollPoint
): boolean => {
  if (
    typeof document === 'undefined' ||
    typeof document.elementFromPoint !== 'function' ||
    typeof window === 'undefined' ||
    typeof window.getComputedStyle !== 'function'
  ) {
    return false
  }
  let el = document.elementFromPoint(point.x, point.y) as HTMLElement | null
  while (el && el !== document.body && el !== document.documentElement) {
    if (el === host) return false
    const style = window.getComputedStyle(el)
    const overflowY = style.overflowY
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      el.scrollHeight > el.clientHeight + 1
    ) {
      return true
    }
    el = el.parentElement
  }
  return false
}

const isPointWithinLockedScrollZone = (
  host: HTMLElement,
  point: DragScrollPoint,
  rect: DOMRect
): boolean =>
  point.x >= rect.left &&
  point.x <= rect.right &&
  point.y >= rect.top - VERTICAL_OVERSHOOT_PX &&
  point.y <= rect.bottom + VERTICAL_OVERSHOOT_PX &&
  !isPointerOverOtherScrollableContainer(host, point)

/**
 * 列表内重排专用锁定滚动器（供 SongListRows 与 SetAutoOrderDialog 使用）：
 * 只要指针 X 仍在该窗格水平范围内，即便指针上移进入表头/工具栏或下移越过底边，也以最大巡航速度平滑滚动。
 */
export function createLockedDragAutoScroll(options: LockedDragAutoScrollOptions) {
  let active = false
  let pointer: DragScrollPoint | null = null
  let frameId: number | null = null
  let lastFrameAt = 0
  let deepHoldSince: number | null = null
  let lastDirection: -1 | 0 | 1 = 0
  let carryPx = 0

  const resetMomentum = () => {
    deepHoldSince = null
    lastDirection = 0
    carryPx = 0
  }

  const step = (now: number) => {
    frameId = null
    if (!active) return

    const dtSec =
      lastFrameAt > 0 ? Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000)) : 1 / 60
    lastFrameAt = now

    const host = options.resolveHost()
    if (host && pointer && host.scrollHeight > host.clientHeight + 1) {
      const rect = host.getBoundingClientRect()
      if (isPointWithinLockedScrollZone(host, pointer, rect)) {
        const headerH = resolveStickyHeaderHeight(host)
        const effectiveTop = rect.top + headerH
        const effectiveBottom = rect.bottom
        const edgeZonePx = resolveAdaptiveEdgeZonePx(effectiveBottom - effectiveTop, 116, 54)
        const holdMs = deepHoldSince !== null ? Math.max(0, now - deepHoldSince) : 0

        const metrics = computeAutoScrollVelocity({
          pointerY: pointer.y,
          effectiveTop,
          effectiveBottom,
          edgeZonePx,
          allowOvershoot: true,
          holdDurationMs: holdMs
        })

        if (metrics.direction !== 0 && canScrollInDirection(host, metrics.direction)) {
          if (metrics.direction !== lastDirection) {
            deepHoldSince = metrics.penetration >= 0.45 ? now : null
            carryPx = 0
            lastDirection = metrics.direction
          } else if (metrics.penetration >= 0.45) {
            if (deepHoldSince === null) deepHoldSince = now
          } else if (metrics.penetration < 0.35) {
            // 指针往列表内部回撤时立即解除巡航高倍速，便于精准落点
            deepHoldSince = null
          }

          const totalDelta = carryPx + metrics.velocityPxPerSec * dtSec
          const wholePx = totalDelta > 0 ? Math.floor(totalDelta) : Math.ceil(totalDelta)
          carryPx = totalDelta - wholePx

          if (wholePx !== 0) {
            const prev = host.scrollTop
            const maxScrollTop = Math.max(0, host.scrollHeight - host.clientHeight)
            host.scrollTop = Math.max(0, Math.min(maxScrollTop, prev + wholePx))
            if (host.scrollTop !== prev) {
              options.onScroll?.()
            }
          }
        } else {
          resetMomentum()
        }
      } else {
        resetMomentum()
      }
    } else {
      resetMomentum()
    }

    frameId = requestAnimationFrame(step)
  }

  return {
    start(initialPoint?: DragScrollPoint | null) {
      active = true
      pointer = initialPoint ? { ...initialPoint } : null
      lastFrameAt = 0
      resetMomentum()
      if (frameId === null && typeof requestAnimationFrame === 'function') {
        frameId = requestAnimationFrame(step)
      }
    },
    updatePointer(nextPoint: DragScrollPoint) {
      pointer = { x: nextPoint.x, y: nextPoint.y }
      if (active && frameId === null && typeof requestAnimationFrame === 'function') {
        frameId = requestAnimationFrame(step)
      }
    },
    isClaimingPointer(): boolean {
      if (!active || !pointer) return false
      const host = options.resolveHost()
      if (!host) return false
      const rect = host.getBoundingClientRect()
      return isPointWithinLockedScrollZone(host, pointer, rect)
    },
    stop() {
      active = false
      pointer = null
      lastFrameAt = 0
      resetMomentum()
      if (frameId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId)
        frameId = null
      }
    }
  }
}

/** 查找指针下方可纵向滚动的树/弹窗容器（排除非重排态歌曲表避免误滚源列表）。 */
function findHoverScrollableTreeContainer(x: number, y: number): HTMLElement | null {
  if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') {
    return null
  }
  let el = document.elementFromPoint(x, y) as HTMLElement | null
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.scrollHeight > el.clientHeight + 2 && el.clientHeight >= 80) {
      // 歌曲列表由重排锁定滚动器接管；普通只读/外拖歌曲列表不随悬停自动滚动
      if (!el.querySelector('.song-rows-root')) {
        const overflowY =
          typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? window.getComputedStyle(el).overflowY
            : ''
        if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
          return el
        }
      }
    }
    el = el.parentElement
  }
  return null
}

let activeLockedCheckers = new Set<() => boolean>()

export function registerLockedAutoScrollClaim(checker: () => boolean): () => void {
  activeLockedCheckers.add(checker)
  return () => {
    activeLockedCheckers.delete(checker)
  }
}

/**
 * 全局悬停容器自动滚动（供各类歌单树、设备树、目标选择树、云盘目录树在拖拽曲目或歌单节点时共用）。
 */
export function createHoverTreeAutoScroller() {
  let active = false
  let pointer: DragScrollPoint | null = null
  let frameId: number | null = null
  let lastFrameAt = 0
  let currentHost: HTMLElement | null = null
  let deepHoldSince: number | null = null
  let lastDirection: -1 | 0 | 1 = 0
  let carryPx = 0

  const reset = () => {
    currentHost = null
    deepHoldSince = null
    lastDirection = 0
    carryPx = 0
  }

  const step = (now: number) => {
    frameId = null
    if (!active) return

    const dtSec =
      lastFrameAt > 0 ? Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000)) : 1 / 60
    lastFrameAt = now

    let claimedByLocked = false
    for (const check of activeLockedCheckers) {
      if (check()) {
        claimedByLocked = true
        break
      }
    }

    if (!claimedByLocked && pointer) {
      const host = findHoverScrollableTreeContainer(pointer.x, pointer.y)
      if (host) {
        if (host !== currentHost) {
          reset()
          currentHost = host
        }
        const rect = host.getBoundingClientRect()
        const headerH = resolveStickyHeaderHeight(host)
        const effectiveTop = rect.top + headerH
        const effectiveBottom = rect.bottom
        const edgeZonePx = resolveAdaptiveEdgeZonePx(effectiveBottom - effectiveTop, 88, 42)
        const holdMs = deepHoldSince !== null ? Math.max(0, now - deepHoldSince) : 0

        const metrics = computeAutoScrollVelocity({
          pointerY: pointer.y,
          effectiveTop,
          effectiveBottom,
          edgeZonePx,
          allowOvershoot: false,
          holdDurationMs: holdMs
        })

        if (metrics.direction !== 0 && canScrollInDirection(host, metrics.direction)) {
          if (metrics.direction !== lastDirection) {
            deepHoldSince = metrics.penetration >= 0.45 ? now : null
            carryPx = 0
            lastDirection = metrics.direction
          } else if (metrics.penetration >= 0.45) {
            if (deepHoldSince === null) deepHoldSince = now
          } else if (metrics.penetration < 0.35) {
            deepHoldSince = null
          }

          const totalDelta = carryPx + metrics.velocityPxPerSec * dtSec
          const wholePx = totalDelta > 0 ? Math.floor(totalDelta) : Math.ceil(totalDelta)
          carryPx = totalDelta - wholePx
          if (wholePx !== 0) {
            const maxScrollTop = Math.max(0, host.scrollHeight - host.clientHeight)
            host.scrollTop = Math.max(0, Math.min(maxScrollTop, host.scrollTop + wholePx))
          }
        } else {
          deepHoldSince = null
          lastDirection = 0
          carryPx = 0
        }
      } else {
        reset()
      }
    } else {
      reset()
    }

    frameId = requestAnimationFrame(step)
  }

  return {
    start(initialPoint?: DragScrollPoint | null) {
      active = true
      pointer = initialPoint ? { ...initialPoint } : null
      lastFrameAt = 0
      reset()
      if (frameId === null && typeof requestAnimationFrame === 'function') {
        frameId = requestAnimationFrame(step)
      }
    },
    updatePointer(nextPoint: DragScrollPoint) {
      pointer = { x: nextPoint.x, y: nextPoint.y }
    },
    stop() {
      active = false
      pointer = null
      lastFrameAt = 0
      reset()
      if (frameId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId)
        frameId = null
      }
    }
  }
}
