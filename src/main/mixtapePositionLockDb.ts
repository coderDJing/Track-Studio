import { randomUUID } from 'node:crypto'
import { readPositionLockIds } from '../shared/mixtapePositionLocks'
import { getLibraryDb, isSqliteRow } from './libraryDb'

export function setMixtapePositionLock(input: {
  playlistId: string
  firstId: string
  secondId: string
  locked: boolean
}) {
  const db = getLibraryDb()
  if (!db || !input || typeof input.locked !== 'boolean' || input.firstId === input.secondId) {
    throw new Error('MIXTAPE_POSITION_LOCK_INVALID')
  }
  return db.transaction(() => {
    const rows = db
      .prepare<{ id: string; info_json: string | null }>(
        'SELECT id, info_json FROM mixtape_items WHERE playlist_uuid = ? AND id IN (?, ?)'
      )
      .all(input.playlistId, input.firstId, input.secondId)
    if (rows.length !== 2) throw new Error('MIXTAPE_POSITION_LOCK_ITEMS_CHANGED')
    const items = rows.map((row) => {
      const info: unknown = JSON.parse(row.info_json || '{}')
      if (!isSqliteRow(info)) throw new Error('MIXTAPE_POSITION_LOCK_INVALID_ITEM')
      return { id: row.id, info, positionLockIds: readPositionLockIds(info.positionLockIds) }
    })
    const shared = items[0].positionLockIds.filter((id) => items[1].positionLockIds.includes(id))
    if (input.locked !== Boolean(shared.length)) {
      const token = randomUUID()
      const update = db.prepare('UPDATE mixtape_items SET info_json = ? WHERE id = ?')
      for (const item of items) {
        item.positionLockIds = input.locked
          ? [...item.positionLockIds, token]
          : item.positionLockIds.filter((id) => !shared.includes(id))
        if (item.positionLockIds.length) item.info.positionLockIds = item.positionLockIds
        else delete item.info.positionLockIds
        update.run(JSON.stringify(item.info), item.id)
      }
    }
    return items.map(({ id, positionLockIds }) => ({ id, positionLockIds }))
  })()
}
