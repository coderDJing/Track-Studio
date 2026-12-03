export function handleNameInputKey(event: KeyboardEvent, confirm: () => void, cancel: () => void) {
  if (event.key !== 'Enter' && event.key !== 'Escape') return
  event.stopPropagation()
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  if (event.key === 'Enter') confirm()
  else cancel()
}
