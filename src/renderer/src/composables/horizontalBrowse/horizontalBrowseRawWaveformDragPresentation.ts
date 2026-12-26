type DragCanvasFrame = {
  viewportStartSec: number
  minViewportStartSec: number
  maxViewportStartSec: number
  pixelsPerSec: number
  offsetCssPx: number
}

type DragCanvasPresentationOptions = {
  getViewportStartSec: () => number
  prefetchLeadSec?: () => number
  requestFrame: (viewportStartSec: number, prefetch?: boolean) => void
  present: (offsetCssPx: number, viewportStartSec: number) => void
}

type Promote = DragCanvasPresentationOptions['present']

const coversViewport = (frame: DragCanvasFrame, viewportStartSec: number) =>
  viewportStartSec >= frame.minViewportStartSec && viewportStartSec <= frame.maxViewportStartSec

const resolveOffset = (frame: DragCanvasFrame, viewportStartSec: number) =>
  frame.offsetCssPx + (frame.viewportStartSec - viewportStartSec) * frame.pixelsPerSec

export const createHorizontalBrowseRawWaveformDragPresentation = (
  options: DragCanvasPresentationOptions
) => {
  let active = false
  let frame: DragCanvasFrame | null = null
  let pending: { token: number; frame: DragCanvasFrame; prefetch: boolean } | null = null
  let prepared: { frame: DragCanvasFrame; promote: Promote } | null = null
  let previousTarget: number | null = null

  const invalidateFrames = () => {
    frame = null
    pending = null
    prepared = null
    previousTarget = null
  }

  const stop = (releaseStartSec: number | null = null) => {
    // 越过曲头松手时目标会从负时间变为 0。只有当前帧能覆盖目标才一起移动波形和段落。
    if (frame && releaseStartSec !== null && coversViewport(frame, releaseStartSec)) {
      options.present(resolveOffset(frame, releaseStartSec), releaseStartSec)
    }
    const wasPending = pending !== null || prepared !== null
    active = false
    invalidateFrames()
    return wasPending
  }

  const start = (initialFrame: DragCanvasFrame | null, prepareFrame: boolean) => {
    stop()
    active = true
    frame = initialFrame
    previousTarget = initialFrame?.viewportStartSec ?? null
    if (prepareFrame && initialFrame) options.requestFrame(initialFrame.viewportStartSec)
  }

  const prefetchNearEdge = (current: DragCanvasFrame, target: number, delta: number) => {
    if (pending || !delta || !options.prefetchLeadSec) return
    const edge = delta > 0 ? current.maxViewportStartSec : current.minViewportStartSec
    const lead = options.prefetchLeadSec()
    if (lead <= 0 || Math.abs(edge - target) > lead) return
    if (prepared && coversViewport(prepared.frame, edge)) return
    prepared = null
    options.requestFrame(edge, true)
  }

  const update = () => {
    if (!active) return
    const target = options.getViewportStartSec()
    const delta = target - (previousTarget ?? target)
    previousTarget = target
    if (frame && coversViewport(frame, target)) {
      options.present(resolveOffset(frame, target), target)
      prefetchNearEdge(frame, target, delta)
      return
    }
    if (prepared) {
      const next = prepared
      prepared = null
      if (coversViewport(next.frame, target)) {
        frame = next.frame
        next.promote(resolveOffset(frame, target), target)
        return
      }
    }
    if (frame) {
      const coveredStart = Math.min(
        frame.maxViewportStartSec,
        Math.max(frame.minViewportStartSec, target)
      )
      options.present(resolveOffset(frame, coveredStart), coveredStart)
    }
    // 快速拖过预绘范围时直接用当前目标取代预绘，常规补画仍只允许一个请求在途。
    if (!pending || (pending.prefetch && !coversViewport(pending.frame, target))) {
      options.requestFrame(target)
    }
  }

  const rememberFrame = (token: number, nextFrame: DragCanvasFrame, prefetch = false) => {
    pending = { token, frame: nextFrame, prefetch }
  }

  const commit = (token: number, ready: boolean, promote: Promote) => {
    if (pending?.token !== token) return
    const { frame: nextFrame, prefetch } = pending
    pending = null
    const target = options.getViewportStartSec()
    if (!ready) {
      if (prefetch && frame && !coversViewport(frame, target)) options.requestFrame(target)
      return
    }
    // 预绘完成不代表用户一定会越界。反向拖动或提前松手时继续用原来的可见帧。
    if (prefetch && frame && coversViewport(frame, target)) {
      prepared = { frame: nextFrame, promote }
      return
    }
    if (!coversViewport(nextFrame, target)) {
      update()
      return
    }
    frame = nextFrame
    promote(resolveOffset(frame, target), target)
  }

  return { isActive: () => active, start, update, rememberFrame, commit, stop, invalidateFrames }
}
