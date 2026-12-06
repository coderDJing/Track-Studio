// Project item IDs may change when a library is merged. The token travels with each
// participating item; its slot preserves the musical direction of the transition.
export type ReviewMembership = { token: string; slot: number; size: number }
export type TransitionReviewRequest = {
  playlistId: string
  change?: { ids: string[]; marked: boolean }
}
export function readReviewMemberships(value: unknown): ReviewMembership[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (v): v is ReviewMembership =>
      !!v &&
      typeof v.token === 'string' &&
      !!v.token &&
      Number.isSafeInteger(v.size) &&
      v.size >= 2 &&
      Number.isSafeInteger(v.slot) &&
      v.slot >= 0 &&
      v.slot < v.size
  )
}
export function collectTransitionReviews(rows: { id: string; memberships: ReviewMembership[] }[]) {
  const groups = new Map<string, { size: number; ids: Map<number, string>; valid: boolean }>()
  for (const row of rows)
    for (const { token, size, slot } of row.memberships) {
      let group = groups.get(token)
      if (!group) {
        group = { size, ids: new Map(), valid: true }
        groups.set(token, group)
      }
      if (group.size !== size || group.ids.has(slot)) group.valid = false
      group.ids.set(slot, row.id)
    }
  const result = new Map<string, string[]>()
  for (const [token, group] of groups) {
    if (!group.valid || group.ids.size !== group.size) continue
    const ids = [...group.ids].sort(([a], [b]) => a - b).map(([, id]) => id)
    if (new Set(ids).size === ids.length) result.set(token, ids)
  }
  return result
}
