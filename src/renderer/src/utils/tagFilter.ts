export type FilterTag = { id: string; name: string }
export type TagMembership = ReadonlyMap<string, readonly string[]>

export function parseTagFilter(value?: string): FilterTag[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter(
          (tag): tag is FilterTag => typeof tag?.id === 'string' && typeof tag.name === 'string'
        )
      : []
  } catch {
    return []
  }
}
