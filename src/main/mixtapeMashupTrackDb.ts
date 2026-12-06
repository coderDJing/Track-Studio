import {
  mashupTrackOrder,
  mashupTrackRow,
  type MashupTrackEdit
} from '../shared/mixtapeMashupTrack'
import { isTrackPitch } from '../shared/mixtapeTrackPitch'
import { mainFilePathKey } from './filePathComparison'
import type { SqliteDatabase } from './libraryDb'

export function writeMashupTrack(db: SqliteDatabase, playlist: string, edit: MashupTrackEdit) {
  if (
    !isTrackPitch(edit.pitch) ||
    !Number.isInteger(edit.lane) ||
    edit.lane < 0 ||
    edit.lane > 3 ||
    !Number.isFinite(edit.startSec) ||
    edit.startSec < 0 ||
    !edit.id ||
    edit.roster.some((r) => r.id === edit.id)
  )
    throw Error('MIXTAPE_INVALID_MATCH')
  const original = mashupTrackOrder(edit, !edit.insert)
  const target = mashupTrackOrder(edit, edit.insert)
  const rows = db
    .prepare<{ id: string; mix_order: number; file_path: string; info_json: string }>(
      'SELECT id,mix_order,file_path,info_json FROM mixtape_items WHERE playlist_uuid=?'
    )
    .all(playlist)
  if (rows.length !== original.size || rows.some((r) => original.get(r.id) !== r.mix_order))
    throw Error('MIXTAPE_ORDER_CHANGED')
  const item = mashupTrackRow(edit)
  if (!edit.insert) {
    const saved = rows.find((r) => r.id === edit.id)
    if (!saved || mainFilePathKey(saved.file_path) !== mainFilePathKey(item.filePath))
      throw Error('MIXTAPE_ORDER_CHANGED')
    const info = JSON.parse(saved.info_json)
    const expected = JSON.parse(item.infoJson)
    // Refuse to discard edits made outside the undo stack. Background analysis can add metadata.
    const derived = /^(?:stem|analysis|energy)|UpdatedAt$/
    for (const field of new Set([...Object.keys(info), ...Object.keys(expected)])) {
      if (!derived.test(field) && JSON.stringify(info[field]) !== JSON.stringify(expected[field]))
        throw Error('MIXTAPE_ORDER_CHANGED')
    }
    db.prepare('DELETE FROM mixtape_items WHERE playlist_uuid=? AND id=?').run(playlist, item.id)
  }
  const move = db.prepare('UPDATE mixtape_items SET mix_order=? WHERE playlist_uuid=? AND id=?')
  for (const r of rows) {
    const order = target.get(r.id)
    if (order !== undefined && order !== r.mix_order) move.run(order, playlist, r.id)
  }
  if (edit.insert) insertMashupTrackRow(db, playlist, item)
}

export function insertMashupTrackRow(
  db: SqliteDatabase,
  playlist: string,
  item: ReturnType<typeof mashupTrackRow>
) {
  db.prepare(
    'INSERT INTO mixtape_items (id,playlist_uuid,file_path,mix_order,info_json,created_at_ms) VALUES(?,?,?,?,?,?)'
  ).run(item.id, playlist, item.filePath, item.mixOrder, item.infoJson, Date.now())
}
