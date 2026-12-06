import { randomUUID } from 'node:crypto'
import { getLibraryDb, isSqliteRow } from './libraryDb'
import { assertLibraryMergeMutationAllowed } from './services/libraryMerge/runtime'
import {
  collectTransitionReviews,
  readReviewMemberships,
  type TransitionReviewRequest
} from '../shared/mixtapeTransitionReviews'

export function accessTransitionReviews(request: TransitionReviewRequest) {
  const db = getLibraryDb()
  if (!db || typeof request?.playlistId !== 'string' || !request.playlistId.trim())
    throw new Error('MIXTAPE_REVIEW_PROJECT_INVALID')
  const playlist = request.playlistId,
    change = request.change
  if (
    change &&
    (typeof change.marked !== 'boolean' ||
      !Array.isArray(change.ids) ||
      change.ids.length < 2 ||
      new Set(change.ids).size !== change.ids.length ||
      change.ids.some((id) => typeof id !== 'string' || !id))
  )
    throw new Error('MIXTAPE_REVIEW_INVALID')
  if (change) assertLibraryMergeMutationAllowed()
  return db.transaction(() => {
    const rows = db
      .prepare<{ id: string; reviews: string | null }>(
        `SELECT id,
      CASE WHEN json_valid(info_json) THEN CASE WHEN json_type(info_json,'$.transitionReviews')='array'
        THEN json_extract(info_json,'$.transitionReviews') END END AS reviews
      FROM mixtape_items WHERE playlist_uuid=?`
      )
      .all(playlist)
    const groups = collectTransitionReviews(
      rows.map((r) => ({
        id: r.id,
        memberships: readReviewMemberships(r.reviews && JSON.parse(r.reviews))
      }))
    )
    if (!change) return [...groups.values()]
    const { ids, marked } = change
    const live = new Set(rows.map((r) => r.id))
    if (ids.some((id) => !live.has(id))) throw new Error('MIXTAPE_REVIEW_ITEMS_CHANGED')
    const matched = new Set(
      [...groups]
        .filter(
          ([, members]) => members.length === ids.length && members.every((id, i) => id === ids[i])
        )
        .map(([token]) => token)
    )
    if (Boolean(matched.size) !== marked) {
      const token = randomUUID()
      const select = db.prepare<{ info_json: string | null }>(
        'SELECT info_json FROM mixtape_items WHERE playlist_uuid=? AND id=?'
      )
      const write = db.prepare(
        'UPDATE mixtape_items SET info_json=? WHERE playlist_uuid=? AND id=?'
      )
      for (const [slot, id] of ids.entries()) {
        const row = select.get(playlist, id)
        const info: unknown = JSON.parse(row?.info_json || '{}')
        if (!isSqliteRow(info)) throw new Error('MIXTAPE_REVIEW_INVALID_ITEM')
        const memberships = readReviewMemberships(info.transitionReviews).filter(
          (m) => !matched.has(m.token)
        )
        if (marked) memberships.push({ token, slot, size: ids.length })
        if (memberships.length) info.transitionReviews = memberships
        else delete info.transitionReviews
        write.run(JSON.stringify(info), playlist, id)
      }
      for (const t of matched) groups.delete(t)
      if (marked) groups.set(token, ids)
    }
    return [...groups.values()]
  })()
}
