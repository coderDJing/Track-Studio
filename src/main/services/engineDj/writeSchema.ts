import type { DatabaseSync } from 'node:sqlite'
import type { PioneerUsbSongEdit } from '../../../shared/pioneerUsbEditing'
import type { PioneerUsbWriteOperation } from '../../../shared/pioneerUsbWrite'
import { performanceTable, requireEngineTable } from './schema'

// Database2 keeps compatible layouts across releases. Only require the tables
// touched by this operation, and never migrate or change the device schema.
export function assertEngineWriteSchema(
  db: DatabaseSync,
  operation: PioneerUsbWriteOperation,
  edit?: PioneerUsbSongEdit
) {
  // Single-track edits use a placeholder shift-grid operation in the USB dispatcher.
  const op = edit ?? operation

  if (op.kind === 'delete-history') {
    requireEngineTable(db, 'Historylist', ['title', 'isDeleted', 'editTime'])
    requireEngineTable(db, 'HistorylistEntity', ['listId', 'trackId', 'startTime'])
    return
  }
  if (
    op.kind === 'add-to-playlist' ||
    op.kind === 'remove-from-playlist' ||
    op.kind === 'reorder' ||
    op.kind === 'delete-playlist' ||
    op.kind === 'delete-tracks'
  ) {
    const deleting =
      op.kind === 'delete-tracks' || (op.kind === 'delete-playlist' && op.deleteExclusiveTracks)
    requireEngineTable(db, 'Track', [
      'originDatabaseUuid',
      'originTrackId',
      ...(deleting ? ['path'] : [])
    ])
    requireEngineTable(db, 'PlaylistEntity', [
      'listId',
      'trackId',
      'databaseUuid',
      'nextEntityId',
      ...(op.kind === 'add-to-playlist' ? ['membershipReference'] : [])
    ])
    if (op.kind !== 'delete-tracks')
      requireEngineTable(
        db,
        'Playlist',
        op.kind === 'delete-playlist' ? ['parentListId', 'nextListId'] : ['lastEditTime']
      )
    if (op.kind === 'delete-playlist' && op.deleteExclusiveTracks)
      requireEngineTable(db, 'PreparelistEntity', ['trackId'])
    return
  }

  const track = ['isPerfomanceDataOfPackedTrackChanged']
  if (edit) track.push('path')
  if (op.kind === 'set-energy-comment') track.push('comment')
  if (op.kind === 'set-key') track.push('key')
  if (op.kind === 'shift-grid' || op.kind === 'replace-grid') track.push('isBeatGridLocked')
  if (op.kind === 'replace-grid') track.push('bpm', 'bpmAnalyzed')
  if (op.kind !== 'set-energy-comment') {
    const table = performanceTable(db)
    if (!table) throw new Error('找不到可写的分析数据表')
    const fields = ['trackData', 'beatData', 'quickCues', 'loops']
    if (table === 'Track') track.push(...fields)
    else requireEngineTable(db, table, fields, 'trackId')
  }
  requireEngineTable(db, 'Track', track)
}
