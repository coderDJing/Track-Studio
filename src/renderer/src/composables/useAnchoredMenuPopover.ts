import { nextTick, onUnmounted, watch, type Ref } from 'vue'
import hotkeys from 'hotkeys-js'
import utils from '@renderer/utils/utils'
import { useAnchoredPopover } from './useAnchoredPopover'

type UseAnchoredMenuPopoverOptions = {
  open: Ref<boolean>
  anchor: Ref<HTMLElement | null>
  panel: Ref<HTMLElement | null>
  scopeId: string
  width: number | ((anchor: DOMRect) => number)
  maxHeight: () => number
  alignBefore?: boolean
  outsideIgnoreSelector?: string
  onClose: () => void
}

export function useAnchoredMenuPopover(options: UseAnchoredMenuPopoverOptions) {
  const { open, anchor, panel, scopeId, onClose } = options
  let scopeActive = false
  let restoreFocusOnClose = false

  const popoverStyle = useAnchoredPopover(open, anchor, panel, {
    width: options.width,
    maxHeight: options.maxHeight,
    alignBefore: options.alignBefore,
    onHide: () => closeWithFocusRestore(false)
  })

  const getMenuItems = () =>
    Array.from(
      panel.value?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not(:disabled):not([aria-disabled="true"])'
      ) ?? []
    )

  const closeWithFocusRestore = (restoreFocus: boolean) => {
    restoreFocusOnClose = restoreFocus
    onClose()
  }

  const isOutsideTarget = (target: Node | null) => {
    if (!target) return false
    if (panel.value?.contains(target) || anchor.value?.contains(target)) return false
    if (
      options.outsideIgnoreSelector &&
      target instanceof Element &&
      target.closest(options.outsideIgnoreSelector)
    ) {
      return false
    }
    return true
  }

  const handleOutsidePointerDown = (event: PointerEvent) => {
    if (!open.value) return
    if (isOutsideTarget(event.target as Node | null)) {
      closeWithFocusRestore(false)
    }
  }

  const handleDocumentFocusIn = (event: FocusEvent) => {
    if (!open.value) return
    if (isOutsideTarget(event.target as Node | null)) {
      closeWithFocusRestore(false)
    }
  }

  const handleWindowBlur = () => {
    if (!open.value) return
    closeWithFocusRestore(false)
  }

  const activate = () => {
    if (scopeActive) return
    hotkeys('esc', scopeId, (event) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return false
      closeWithFocusRestore(true)
      return false
    })
    utils.setHotkeysScpoe(scopeId)
    window.addEventListener('pointerdown', handleOutsidePointerDown, true)
    document.addEventListener('focusin', handleDocumentFocusIn, true)
    window.addEventListener('blur', handleWindowBlur)
    scopeActive = true
  }

  const deactivate = (restoreFocus: boolean) => {
    if (scopeActive) {
      hotkeys.unbind('esc', scopeId)
      utils.delHotkeysScope(scopeId)
      window.removeEventListener('pointerdown', handleOutsidePointerDown, true)
      document.removeEventListener('focusin', handleDocumentFocusIn, true)
      window.removeEventListener('blur', handleWindowBlur)
      scopeActive = false
    }
    if (restoreFocus && anchor.value?.isConnected) {
      anchor.value.focus({ preventScroll: true })
    }
  }

  watch(open, async (visible) => {
    if (visible) {
      restoreFocusOnClose = false
      activate()
      await nextTick()
      if (!open.value) return
      const firstItem = getMenuItems()[0]
      ;(firstItem ?? panel.value)?.focus({ preventScroll: true })
      return
    }
    const shouldRestore = restoreFocusOnClose
    restoreFocusOnClose = false
    deactivate(shouldRestore)
  })

  const handleMenuKeydown = (event: KeyboardEvent) => {
    if (
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) closeWithFocusRestore(true)
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      closeWithFocusRestore(true)
      return
    }
    const items = getMenuItems()
    if (!items.length) return
    const currentIndex = items.findIndex((item) => item === document.activeElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      items[currentIndex < 0 ? 0 : (currentIndex + 1) % items.length]?.focus({
        preventScroll: true
      })
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      items[
        currentIndex < 0 ? items.length - 1 : (currentIndex + items.length - 1) % items.length
      ]?.focus({
        preventScroll: true
      })
    } else if (event.key === 'Home') {
      event.preventDefault()
      event.stopPropagation()
      items[0]?.focus({ preventScroll: true })
    } else if (event.key === 'End') {
      event.preventDefault()
      event.stopPropagation()
      items[items.length - 1]?.focus({ preventScroll: true })
    }
  }

  onUnmounted(() => {
    deactivate(false)
  })

  return {
    popoverStyle,
    handleMenuKeydown,
    closeWithFocusRestore
  }
}
