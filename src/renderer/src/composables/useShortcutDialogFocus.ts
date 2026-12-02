import { onMounted, onUnmounted, useTemplateRef } from 'vue'

export function useShortcutDialogFocus() {
  const dialog = useTemplateRef<HTMLElement>('shortcutDialog')
  const opener = document.activeElement

  onMounted(() => dialog.value?.focus({ preventScroll: true }))
  onUnmounted(() => {
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
  })

  function cycleButtons(event: KeyboardEvent) {
    const buttons = dialog.value?.querySelectorAll<HTMLButtonElement>('button:enabled')
    if (!buttons?.length) return
    const current = Array.from(buttons).findIndex((button) => button === document.activeElement)
    const next = event.shiftKey
      ? current <= 0
        ? buttons.length - 1
        : current - 1
      : (current + 1) % buttons.length
    buttons[next].focus()
  }

  return { dialog, cycleButtons }
}
