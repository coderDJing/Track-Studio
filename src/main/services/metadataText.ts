export function firstString(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined
  for (const item of value) {
    if (typeof item === 'string') {
      const text = item.trim()
      if (text) return text
      continue
    }
    if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
      const text = item.text.trim()
      if (text) return text
    }
  }
  return undefined
}
