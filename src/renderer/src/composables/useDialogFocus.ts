import { onMounted, onUnmounted, type Ref } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import utils from '@renderer/utils/utils'

export function getDialogTabStops(shell: HTMLElement): HTMLElement[] {
  const elements = shell.querySelectorAll<HTMLElement>(
    'button, input, select, textarea, a[href], [tabindex], [contenteditable="true"], [contenteditable=""]'
  )
  return Array.from(elements)
    .filter(
      (element) =>
        !element.matches(':disabled') &&
        !element.closest('[inert]') &&
        element.tabIndex >= 0 &&
        element.getClientRects().length > 0 &&
        shell.ownerDocument.defaultView?.getComputedStyle(element).visibility === 'visible'
    )
    .sort(
      (left, right) =>
        (left.tabIndex || Number.MAX_SAFE_INTEGER) - (right.tabIndex || Number.MAX_SAFE_INTEGER)
    )
}

export function useDialogFocus(shell: Readonly<Ref<HTMLElement | null>>) {
  const opener = typeof document !== 'undefined' ? document.activeElement : null

  function keepTabInDialog(event: KeyboardEvent) {
    const dialog = shell.value
    if (!dialog || event.defaultPrevented) return
    const focusable = getDialogTabStops(dialog)
    const active = dialog.ownerDocument.activeElement
    const edge = event.shiftKey ? focusable[0] : focusable.at(-1)
    if (active === edge || !focusable.some((element) => element === active)) {
      event.preventDefault()
      const next = event.shiftKey ? focusable.at(-1) : focusable[0]
      const target = next ?? dialog
      target.focus?.()
    }
  }

  onUnmounted(() => {
    if (
      typeof document !== 'undefined' &&
      typeof HTMLElement !== 'undefined' &&
      document.activeElement === document.body &&
      opener instanceof HTMLElement &&
      opener.isConnected
    )
      opener.focus({ preventScroll: true })
  })
  return { keepTabInDialog }
}

export function useScopedDialogFocus(
  shell: Readonly<Ref<HTMLElement | null>>,
  close?: () => void,
  options?: { focusShell?: boolean }
) {
  const titleId = uuidV4()
  const { keepTabInDialog } = useDialogFocus(shell)
  onMounted(() => {
    utils.setHotkeysScpoe(titleId)
    if (options?.focusShell !== false && typeof shell.value?.focus === 'function') {
      shell.value.focus({ preventScroll: true })
    }
  })
  onUnmounted(() => utils.delHotkeysScope(titleId))

  function handleEscape(event: KeyboardEvent) {
    if (!close || event.isComposing || event.keyCode === 229 || event.repeat) return
    event.preventDefault()
    event.stopPropagation()
    close()
  }
  return { titleId, keepTabInDialog, handleEscape }
}
