type WaveformSeekOptions = {
  target: () => string
  commit: (ratio: number, target: string) => void
  preview: (ratio: number | null) => void
  deferPreload?: (start: boolean) => void
}

export function bindWaveformSeek(layer: HTMLElement, options: WaveformSeekOptions) {
  let drag: { pointerId: number; target: string } | null = null
  const ratioAt = (event: PointerEvent) => {
    const rect = layer.getBoundingClientRect()
    return rect.width > 0
      ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      : null
  }
  const down = (event: PointerEvent) => {
    if (drag || event.button !== 0 || !event.isPrimary) return
    const target = options.target()
    const ratio = ratioAt(event)
    if (!target || ratio === null) return
    layer.setPointerCapture(event.pointerId)
    drag = { pointerId: event.pointerId, target }
    options.preview(ratio)
    options.deferPreload?.(true)
  }
  const move = (event: PointerEvent) => {
    if (!event.isPrimary || (drag && drag.pointerId !== event.pointerId)) return
    options.preview(ratioAt(event))
    if (drag) options.deferPreload?.(false)
  }
  const end = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    const { target } = drag
    drag = null
    if (layer.hasPointerCapture(event.pointerId)) layer.releasePointerCapture(event.pointerId)
    options.preview(null)
    if (event.type !== 'pointerup' || options.target() !== target) return
    const ratio = ratioAt(event)
    if (ratio !== null) options.commit(ratio, target)
  }
  const leave = () => {
    if (!drag) options.preview(null)
  }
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
    if (drag && layer.hasPointerCapture(drag.pointerId)) layer.releasePointerCapture(drag.pointerId)
    drag = null
  }
}
