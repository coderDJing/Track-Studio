import { watch } from 'vue'

type WaveformSeekOptions = {
  target: () => string
  commit: (ratio: number, target: string) => void
  preview: (ratio: number | null) => void
  onDragStateChange?: (dragging: boolean) => void
  deferPreload?: (start: boolean) => void
}

const SEEK_CANCEL_VERTICAL_THRESHOLD_PX = 80

export function bindWaveformSeek(layer: HTMLElement, options: WaveformSeekOptions) {
  let drag: { pointerId: number; target: string; cancelledOutOfBounds: boolean } | null = null
  const ratioAt = (event: PointerEvent) => {
    const rect = layer.getBoundingClientRect()
    return rect.width > 0
      ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      : null
  }
  const isVerticallyCancelled = (event: PointerEvent) => {
    const rect = layer.getBoundingClientRect()
    if (
      !Number.isFinite(rect.top) ||
      !Number.isFinite(rect.height) ||
      rect.height <= 0 ||
      !Number.isFinite(event.clientY)
    ) {
      return false
    }
    const dist =
      event.clientY < rect.top
        ? rect.top - event.clientY
        : event.clientY > rect.bottom
          ? event.clientY - rect.bottom
          : 0
    return dist > SEEK_CANCEL_VERTICAL_THRESHOLD_PX
  }
  const reset = () => {
    const previous = drag
    drag = null
    if (previous && layer.hasPointerCapture(previous.pointerId)) {
      layer.releasePointerCapture(previous.pointerId)
    }
    if (previous) options.onDragStateChange?.(false)
    options.preview(null)
  }
  const handleKeydown = (event: KeyboardEvent) => {
    if (!drag || event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    reset()
  }
  const down = (event: PointerEvent) => {
    if (drag || event.button !== 0 || !event.isPrimary) return
    const target = options.target()
    const ratio = ratioAt(event)
    if (!target || ratio === null) return
    layer.setPointerCapture(event.pointerId)
    drag = { pointerId: event.pointerId, target, cancelledOutOfBounds: false }
    options.onDragStateChange?.(true)
    options.preview(ratio)
    options.deferPreload?.(true)
  }
  const move = (event: PointerEvent) => {
    if (!event.isPrimary || (drag && drag.pointerId !== event.pointerId)) return
    const target = options.target()
    if (drag && (!(event.buttons & 1) || target !== drag.target)) {
      reset()
      return
    }
    if (drag) {
      drag.cancelledOutOfBounds = isVerticallyCancelled(event)
      options.preview(drag.cancelledOutOfBounds || !target ? null : ratioAt(event))
      options.deferPreload?.(false)
      return
    }
    options.preview(target ? ratioAt(event) : null)
  }
  const end = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    const { target } = drag
    const cancelledByVerticalDrag =
      event.type === 'pointerup' && (drag.cancelledOutOfBounds || isVerticallyCancelled(event))
    reset()
    if (event.type !== 'pointerup' || cancelledByVerticalDrag || options.target() !== target) return
    const ratio = ratioAt(event)
    if (ratio !== null) options.commit(ratio, target)
  }
  const leave = () => {
    if (!drag) options.preview(null)
  }
  const view = layer.ownerDocument.defaultView
  const stopWatchingTarget = watch(options.target, reset, { flush: 'sync' })
  view?.addEventListener('blur', reset)
  view?.addEventListener('keydown', handleKeydown, true)
  layer.addEventListener('pointerdown', down)
  layer.addEventListener('pointermove', move)
  layer.addEventListener('pointerup', end)
  layer.addEventListener('pointercancel', end)
  layer.addEventListener('lostpointercapture', end)
  layer.addEventListener('pointerleave', leave)
  return () => {
    layer.removeEventListener('pointerdown', down)
    layer.removeEventListener('pointermove', move)
    layer.removeEventListener('pointerup', end)
    layer.removeEventListener('pointercancel', end)
    layer.removeEventListener('lostpointercapture', end)
    layer.removeEventListener('pointerleave', leave)
    view?.removeEventListener('blur', reset)
    view?.removeEventListener('keydown', handleKeydown, true)
    stopWatchingTarget()
    reset()
  }
}
