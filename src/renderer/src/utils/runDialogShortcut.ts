export function runDialogShortcut(event: KeyboardEvent, action: () => void) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  event.stopPropagation()
  event.preventDefault()
  if (!event.repeat) action()
}
