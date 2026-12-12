import { isRhythmField } from '../shared/mixtapeRhythmFx'
import { getLibraryDb, isSqliteRow } from './libraryDb'
import {
  moveFields,
  validAutomation,
  type TransitionMoveRequest
} from '../shared/mixtapeTransitionMove'
import { isDeepStrictEqual } from 'node:util'

export function saveTransitionMove({ playlistId, changes }: TransitionMoveRequest) {
  const db = getLibraryDb()
  if (!db || !playlistId || !Array.isArray(changes) || !changes.length)
    throw Error('MIXTAPE_TRANSITION_INVALID')
  if (changes.length > 2 * moveFields.length) {
    const row = db
      .prepare<{ total: number }>(
        'SELECT COUNT(*) AS total FROM mixtape_items WHERE playlist_uuid=?'
      )
      .get(playlistId)
    if (!row || changes.length > row.total * moveFields.length)
      throw Error('MIXTAPE_TRANSITION_INVALID')
  }
  const select = db.prepare<{ info_json: string }>(
    'SELECT info_json FROM mixtape_items WHERE playlist_uuid=? AND id=?'
  )
  const write = db.prepare('UPDATE mixtape_items SET info_json=? WHERE playlist_uuid=? AND id=?')
  db.transaction(() => {
    const items = new Map<string, Record<string, unknown>>()
    for (const { id, field, before, after } of changes) {
      if (!moveFields.includes(field)) throw Error('MIXTAPE_TRANSITION_INVALID')
      const optional = isRhythmField(field) || field.endsWith('Envelope')
      const valid = (points: unknown) =>
        (optional && Array.isArray(points) && points.length === 0) || validAutomation(field, points)
      if (!valid(before) || !valid(after)) throw Error('MIXTAPE_TRANSITION_INVALID')
      let info = items.get(id)
      if (!info) {
        const row = select.get(playlistId, id)
        const data: unknown = row && JSON.parse(row.info_json || '{}')
        if (!isSqliteRow(data)) throw Error('MIXTAPE_TRANSITION_CHANGED')
        items.set(id, data)
        info = data
      }
      const current = optional ? (info[field] ?? []) : info[field]
      if (!isDeepStrictEqual(current, before)) throw Error('MIXTAPE_TRANSITION_CHANGED')
      if (optional && !after.length) delete info[field]
      else info[field] = after
      info[field + 'UpdatedAt'] = Date.now()
    }
    for (const [id, info] of items) write.run(JSON.stringify(info), playlistId, id)
  })()
}
