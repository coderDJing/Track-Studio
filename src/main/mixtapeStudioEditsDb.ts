import { isDeepStrictEqual as equal } from 'node:util'
import { getLibraryDb, isSqliteRow } from './libraryDb'
import { readPositionLockIds } from '../shared/mixtapePositionLocks'
import { normalizeTrackCuts } from '../shared/mixtapeTrackCuts'
import { readStudioTrackBlocks } from '../shared/mixtapeStudioTransitionFx'
import { validAutomation } from '../shared/mixtapeTransitionMove'
import { assertLibraryMergeMutationAllowed } from './services/libraryMerge/runtime'
import { spliceRangeFields, type CutState, type StudioEdit } from '../shared/mixtapeStudioEdits'

const validLocks = (ids: string[]) => Array.isArray(ids) && equal(ids, readPositionLockIds(ids))
function validLoops(value: unknown) {
  if (!Array.isArray(value)) return false
  let end = 0
  for (const row of value) {
    if (
      !row ||
      !Number.isFinite(row.startSec) ||
      !Number.isFinite(row.endSec) ||
      row.startSec < end ||
      row.endSec <= row.startSec ||
      !Number.isSafeInteger(row.repeatCount) ||
      row.repeatCount < 1 ||
      row.repeatCount > 32 ||
      Object.keys(row).length !== 3
    )
      return false
    end = row.endSec
  }
  return true
}
const validCut = (state: CutState) =>
  state &&
  Array.isArray(state.cuts) &&
  equal(normalizeTrackCuts(state.cuts), state.cuts) &&
  (state.mixOutSec === null || (Number.isFinite(state.mixOutSec) && state.mixOutSec > 0))

export function applyMixtapeStudioEdit(playlistId: string, edit: StudioEdit) {
  assertLibraryMergeMutationAllowed()
  const db = getLibraryDb()
  if (!db || !playlistId || !edit) throw new Error('MIXTAPE_EDIT_INVALID')
  return db.transaction(() => {
    const read = db.prepare<{ info_json: string | null }>(
      'SELECT info_json FROM mixtape_items WHERE playlist_uuid = ? AND id = ?'
    )
    const write = db.prepare(
      'UPDATE mixtape_items SET info_json = ? WHERE playlist_uuid = ? AND id = ?'
    )
    function infoFor(id: string) {
      const row = read.get(playlistId, id)
      if (!row) throw new Error('MIXTAPE_EDIT_ITEM_CHANGED')
      const info: unknown = JSON.parse(row.info_json || '{}')
      if (!isSqliteRow(info)) throw new Error('MIXTAPE_EDIT_INVALID_ITEM')
      return info
    }
    if (edit.kind === 'cut') {
      const info = infoFor(edit.id)
      if (
        !validCut(edit.before) ||
        !validCut(edit.after) ||
        !equal(normalizeTrackCuts(info.studioCuts), normalizeTrackCuts(edit.before.cuts)) ||
        (info.mixOutSec ?? null) !== edit.before.mixOutSec ||
        !equal(readPositionLockIds(info.positionLockIds), edit.positionLockIds)
      )
        throw new Error('MIXTAPE_EDIT_CHANGED')
      if (edit.before.loops !== undefined || edit.after.loops !== undefined) {
        const saved = info.loopSegments ?? (info.loopSegment ? [info.loopSegment] : [])
        const next = edit.after.loops
        if (
          !validLoops(edit.before.loops) ||
          !equal(saved, edit.before.loops) ||
          !next ||
          !validLoops(next)
        )
          throw new Error('MIXTAPE_EDIT_CHANGED')
        if (next.length) {
          info.loopSegments = next
          info.loopSegment = next[0]
        } else {
          delete info.loopSegment
          delete info.loopSegments
        }
        info.loopSegmentUpdatedAt = info.loopSegmentsUpdatedAt = Date.now()
      }
      if (edit.before.blocks !== undefined || edit.after.blocks !== undefined) {
        const next = edit.after.blocks
        if (
          !next ||
          !equal(info.studioTrackBlocks ?? [], edit.before.blocks) ||
          !equal(next, readStudioTrackBlocks(next))
        )
          throw Error('MIXTAPE_EDIT_CHANGED')
        if (next.length) info.studioTrackBlocks = next
        else delete info.studioTrackBlocks
      }
      for (const field of spliceRangeFields) {
        const before = edit.before.ranges[field],
          after = edit.after.ranges[field]
        if (!before && !after) continue
        if (
          !before ||
          !after ||
          !equal(info[field] ?? [], before) ||
          (after.length && !validAutomation(field, after))
        )
          throw new Error('MIXTAPE_EDIT_CHANGED')
        if (after.length) info[field] = after
        else delete info[field]
      }
      if (edit.after.cuts.length) info.studioCuts = normalizeTrackCuts(edit.after.cuts)
      else delete info.studioCuts
      if (edit.after.mixOutSec !== null) info.mixOutSec = edit.after.mixOutSec
      else delete info.mixOutSec
      write.run(JSON.stringify(info), playlistId, edit.id)
    } else if (
      edit.kind === 'locks' &&
      Array.isArray(edit.rows) &&
      edit.rows.length &&
      new Set(edit.rows.map((r) => r.id)).size === edit.rows.length
    ) {
      for (const row of edit.rows) {
        const info = infoFor(row.id)
        if (!validLocks(row.after) || !equal(readPositionLockIds(info.positionLockIds), row.before))
          throw new Error('MIXTAPE_EDIT_CHANGED')
        if (row.after.length) info.positionLockIds = row.after
        else delete info.positionLockIds
        write.run(JSON.stringify(info), playlistId, row.id)
      }
    } else throw new Error('MIXTAPE_EDIT_INVALID')
    return true
  })()
}
