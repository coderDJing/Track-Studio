import { setMetaValue } from '../libraryDb'
import type { CuePair } from '../../shared/cueOwnership'
import type { CueTarget } from '../../shared/cueBatch'
import type { CueDatabase } from './cueTemplateStore'

const PREFIX = 'cue_template_undo_v1:'
export type CueUndoEntry = {
  target: CueTarget
  identity: string
  before: CuePair
  after: CuePair
}

export function cueHistory(db: CueDatabase) {
  const row = db
    .prepare<{ first: string | null; count: number }>(
      'SELECT min(key) AS first, count(*) AS count FROM meta WHERE key GLOB ?'
    )
    .get(PREFIX + '*')
  if (!row?.first) return null
  return { batchId: row.first.slice(PREFIX.length, row.first.lastIndexOf(':')), count: row.count }
}

export function cueJournalKeys(db: CueDatabase, batchId: string) {
  if (!batchId || batchId !== cueHistory(db)?.batchId) throw new Error('Cue batch changed')
  return db
    .prepare<{ key: string }>('SELECT key FROM meta WHERE key GLOB ?')
    .all(PREFIX + batchId + ':*')
}

export function recordCueChange(
  db: CueDatabase,
  batchId: string,
  index: number,
  entry: CueUndoEntry
) {
  if (index === 0) db.prepare('DELETE FROM meta WHERE key GLOB ?').run(PREFIX + '*')
  setMetaValue(db, PREFIX + batchId + ':' + index, JSON.stringify(entry))
}

export function clearCueChange(db: CueDatabase, key: string) {
  db.prepare('DELETE FROM meta WHERE key = ?').run(key)
}
