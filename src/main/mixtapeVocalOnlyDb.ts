import { getLibraryDb, isSqliteRow } from './libraryDb'
import {
  isStemRangeField,
  stemRangeFields,
  readVocalOnlyRanges,
  type StemRangeChange,
  type VocalOnlyRange
} from '../shared/mixtapeVocalOnly'

type RangeRequest = { playlistId: string; trackId: string } & (
  | { changes: StemRangeChange[] }
  | { field?: string; before: VocalOnlyRange[]; after: VocalOnlyRange[] }
)

export function saveMixtapeVocalOnlyRanges(input: RangeRequest) {
  const db = getLibraryDb()
  if (!db || !input) throw new Error('MIXTAPE_VOCAL_ONLY_INVALID')
  const batch = 'changes' in input
  const changes = batch ? input.changes : [{ ...input, field: input.field ?? 'vocalOnlyRanges' }]
  if (!Array.isArray(changes) || !changes.length || changes.length > stemRangeFields.length)
    throw new Error('MIXTAPE_VOCAL_ONLY_INVALID')
  const fields = new Set<string>()
  for (const change of changes) {
    if (
      !change ||
      !isStemRangeField(change.field) ||
      fields.has(change.field) ||
      !Array.isArray(change.before) ||
      !Array.isArray(change.after) ||
      readVocalOnlyRanges(change.before).length !== change.before.length ||
      readVocalOnlyRanges(change.after).length !== change.after.length
    )
      throw new Error('MIXTAPE_VOCAL_ONLY_INVALID')
    fields.add(change.field)
  }
  return db.transaction(() => {
    const row = db
      .prepare<{ info_json: string | null }>(
        'SELECT info_json FROM mixtape_items WHERE id = ? AND playlist_uuid = ?'
      )
      .get(input.trackId, input.playlistId)
    if (!row) throw new Error('MIXTAPE_VOCAL_ONLY_TRACK_CHANGED')
    const info: unknown = JSON.parse(row.info_json || '{}')
    if (!isSqliteRow(info)) throw new Error('MIXTAPE_VOCAL_ONLY_TRACK_CHANGED')
    for (const { field, before, after } of changes) {
      if (
        JSON.stringify(readVocalOnlyRanges(info[field])) !==
        JSON.stringify(readVocalOnlyRanges(before))
      )
        throw new Error('MIXTAPE_VOCAL_ONLY_TRACK_CHANGED')
      const next = readVocalOnlyRanges(after)
      if (next.length) info[field] = next
      else delete info[field]
    }
    db.prepare('UPDATE mixtape_items SET info_json = ? WHERE id = ? AND playlist_uuid = ?').run(
      JSON.stringify(info),
      input.trackId,
      input.playlistId
    )
    return batch ? true : readVocalOnlyRanges(info[changes[0].field])
  })()
}
