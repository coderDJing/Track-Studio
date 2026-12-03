export function shortcutMainKey(event: KeyboardEvent): string | null {
  const key = event.key.toUpperCase()
  const keypadDigit = /^Numpad([0-9])$/.exec(event.code)?.[1]
  if (keypadDigit && /^[0-9]$/.test(key)) return 'num' + keypadDigit
  if (/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(key)) return key
  // Option on macOS and Shift on the number row can turn the key into a symbol.
  const physicalKey = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code)
  return physicalKey ? physicalKey[1] || physicalKey[2] : null
}

export function shortcutModifiers(event: KeyboardEvent, platform: string): string[] {
  const modifiers: string[] = []
  if (event.ctrlKey) modifiers.push('Ctrl')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')
  if (event.metaKey) modifiers.push(platform === 'darwin' ? 'Command' : 'Super')
  return modifiers
}
