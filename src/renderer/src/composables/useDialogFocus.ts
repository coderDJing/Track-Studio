import { onMounted, onUnmounted, type Ref } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import utils from '@renderer/utils/utils'

export function useDialogFocus(shell: Readonly<Ref<HTMLElement | null>>) {
  const opener = document.activeElement

  function keepTabInDialog(event: KeyboardEvent) {
    if (!shell.value) return
    const focusable = Array.from(
      shell.value.querySelectorAll<HTMLElement>(
        'button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex]'
      )
    ).filter((el) => !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length > 0)
    const edge = event.shiftKey ? focusable[0] : focusable.at(-1)
    if (document.activeElement === edge || document.activeElement === shell.value) {
      event.preventDefault()
      const next = event.shiftKey ? focusable.at(-1) : focusable[0]
      next?.focus()
    }
  }

  onUnmounted(() => {
    if (
      document.activeElement === document.body &&
      opener instanceof HTMLElement &&
      opener.isConnected
    )
      opener.focus({ preventScroll: true })
  })
  return { keepTabInDialog }
}

export function useScopedDialogFocus(shell: Readonly<Ref<HTMLElement | null>>, close?: () => void) {
  const titleId = uuidV4()
  const { keepTabInDialog } = useDialogFocus(shell)
  onMounted(() => {
    utils.setHotkeysScpoe(titleId)
    shell.value?.focus({ preventScroll: true })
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
