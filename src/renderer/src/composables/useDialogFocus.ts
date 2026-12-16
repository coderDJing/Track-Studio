import { onMounted, onUnmounted, type Ref } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import utils from '@renderer/utils/utils'

export function getDialogTabStops(shell: HTMLElement): HTMLElement[] {
  const elements = shell.querySelectorAll<HTMLElement>(
    'button, input, select, textarea, a[href], details > summary:first-of-type, [tabindex], [contenteditable="true"], [contenteditable=""]'
  )
  const visible = Array.from(elements).filter(
    (element) =>
      !element.matches(':disabled') &&
      !element.closest('[inert]') &&
      element.tabIndex >= 0 &&
      element.getClientRects().length > 0 &&
      shell.ownerDocument.defaultView?.getComputedStyle(element).visibility === 'visible'
  )
  const isNamedRadio = (element: HTMLElement): element is HTMLInputElement =>
    typeof HTMLInputElement !== 'undefined' &&
    element instanceof HTMLInputElement &&
    element.type === 'radio' &&
    Boolean(element.name)
  const checkedRadioNames = new Set<string>()
  for (const element of visible) {
    if (isNamedRadio(element) && element.checked) checkedRadioNames.add(element.name)
  }
  const seenUncheckedRadioNames = new Set<string>()
  return visible
    .filter((element) => {
      if (!isNamedRadio(element)) return true
      if (checkedRadioNames.has(element.name)) return element.checked
      if (seenUncheckedRadioNames.has(element.name)) return false
      seenUncheckedRadioNames.add(element.name)
      return true
    })
    .sort(
      (left, right) =>
        (left.tabIndex || Number.MAX_SAFE_INTEGER) - (right.tabIndex || Number.MAX_SAFE_INTEGER)
    )
}

export function keepTabInContainer(container: HTMLElement | null, event: KeyboardEvent) {
  if (!container || event.defaultPrevented) return
  const focusable = getDialogTabStops(container)
  const active = container.ownerDocument.activeElement
  const edge = event.shiftKey ? focusable[0] : focusable.at(-1)
  if (active === edge || !focusable.some((element) => element === active)) {
    event.preventDefault()
    const next = event.shiftKey ? focusable.at(-1) : focusable[0]
    const target = next ?? container
    target.focus?.()
  }
}

export function useDialogFocus(shell: Readonly<Ref<HTMLElement | null>>) {
  const opener = typeof document !== 'undefined' ? document.activeElement : null

  function keepTabInDialog(event: KeyboardEvent) {
    keepTabInContainer(shell.value, event)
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

  function handleWindowFallbackKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    if (typeof hotkeys?.getScope === 'function' && hotkeys.getScope() !== titleId) return
    const dialog = shell.value
    if (!dialog) return
    const active = typeof document !== 'undefined' ? document.activeElement : null
    const inside =
      active !== null &&
      typeof Node !== 'undefined' &&
      active instanceof Node &&
      typeof dialog.contains === 'function' &&
      dialog.contains(active)
    if (inside) return
    if (
      event.key === 'Escape' &&
      close &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.repeat
    ) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      keepTabInDialog(event)
    }
  }

  onMounted(() => {
    utils.setHotkeysScpoe(titleId)
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', handleWindowFallbackKeydown, true)
    }
    if (options?.focusShell !== false && typeof shell.value?.focus === 'function') {
      shell.value.focus({ preventScroll: true })
    }
  })
  onUnmounted(() => {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', handleWindowFallbackKeydown, true)
    }
    utils.delHotkeysScope(titleId)
  })

  function handleEscape(event: KeyboardEvent) {
    if (!close || event.isComposing || event.keyCode === 229 || event.repeat) return
    event.preventDefault()
    event.stopPropagation()
    close()
  }
  return { titleId, keepTabInDialog, handleEscape }
}
