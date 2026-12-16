import { onBeforeUnmount, ref, watch, type CSSProperties, type Ref } from 'vue'
import { isOverlayAnchorVisible, positionPopover } from '../utils/overlayLayout'

/** Body-teleported panels follow their anchor even while a dialog is dragged. */
export function useAnchoredPopover(
  open: Ref<boolean>,
  anchor: Ref<HTMLElement | null>,
  panel: Ref<HTMLElement | null>,
  options: {
    width?: number | ((anchor: DOMRect) => number)
    maxHeight: () => number
    center?: boolean
    alignBefore?: boolean
    contentHeight?: () => number
    onHide?: () => void
  }
) {
  const style = ref<CSSProperties>({ visibility: 'hidden' })
  let frame = 0
  let observer: IntersectionObserver | undefined
  let previous = ''
  const hidePopover = () => {
    if (options.onHide) options.onHide()
    else open.value = false
  }
  const update = () => {
    if (!open.value) return
    const trigger = anchor.value
    const element = panel.value
    if (!trigger || !isOverlayAnchorVisible(trigger)) {
      hidePopover()
      return
    }
    if (element) {
      const rect = trigger.getBoundingClientRect()
      const targetWidth =
        typeof options.width === 'function' ? options.width(rect) : (options.width ?? rect.width)
      const { left, top, width, maxHeight } = positionPopover({
        anchor: rect,
        width: targetWidth,
        contentHeight: options.contentHeight?.() ?? element.scrollHeight + 2,
        maxHeight: options.maxHeight(),
        center: options.center,
        alignBefore: options.alignBefore,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight
      })
      if (!width || !maxHeight) {
        hidePopover()
        return
      }
      const next = `${left},${top},${width},${maxHeight}`
      if (next !== previous) {
        previous = next
        style.value = {
          position: 'fixed',
          left: `${left}px`,
          top: `${top}px`,
          width: `${width}px`,
          maxHeight: `${maxHeight}px`,
          visibility: 'visible'
        }
      }
    }
    frame = requestAnimationFrame(update)
  }
  const stopTracking = () => {
    cancelAnimationFrame(frame)
    observer?.disconnect()
    observer = undefined
  }
  watch(
    [open, anchor],
    ([visible, trigger]) => {
      stopTracking()
      previous = ''
      style.value = { visibility: 'hidden' }
      if (!visible) return
      if (!trigger) {
        hidePopover()
        return
      }
      const current = new IntersectionObserver(([entry]) => {
        if (observer !== current || !entry) return
        if (
          !entry.isIntersecting ||
          !entry.intersectionRect.width ||
          !entry.intersectionRect.height
        ) {
          hidePopover()
        }
      })
      observer = current
      current.observe(trigger)
      frame = requestAnimationFrame(update)
    },
    { flush: 'post' }
  )
  onBeforeUnmount(stopTracking)
  return style
}
