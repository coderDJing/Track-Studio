import { createHash, randomUUID } from 'node:crypto'
import { statSync, type Stats } from 'node:fs'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb, getMetaValue } from '../libraryDb'
import type { ISongHotCue, ISongMemoryCue } from '../../types/globals'

export const SET_BASE_KEY = 'set_library_sync_base_v1'
export type CueFields = { hotCues?: ISongHotCue[]; memoryCues?: ISongMemoryCue[] }
export type TrackedCues = CueFields & {
  audioSha: string
  signature: string
  setSyncHotCueEdit?: string
}
export const cuePathKey = (file: string) =>
  createHash('sha256').update(mainFilePathKey(file)).digest('hex')
export const cueSignature = (s: Stats) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':')
let editGeneration = 0
export const trackedCueGeneration = () => editGeneration
export function readTrackedCueFiles(): Record<string, TrackedCues> {
  const db = getLibraryDb()
  return db ? (JSON.parse(getMetaValue(db, SET_BASE_KEY) || 'null')?.cueFiles ?? {}) : {}
}
function storedCues(file: string): TrackedCues | undefined {
  const db = getLibraryDb()
  if (!db) return
  const field = '$.cueFiles.' + cuePathKey(file)
  const raw = db
    .prepare<{ entry: string | null }>(
      'SELECT json_extract(value, ?) AS entry FROM meta WHERE key=?'
    )
    .get(field, SET_BASE_KEY)?.entry
  if (!raw) return
  return JSON.parse(raw) as TrackedCues
}
export function readTrackedCues(file: string): TrackedCues | undefined {
  const record = storedCues(file)
  if (!record) return
  const stat = statSync(file, { throwIfNoEntry: false })
  if (stat && record.signature === cueSignature(stat)) return record
}
// Only an explicit editor write changes tracked pads between two successful applies.
export function recordTrackedCueEdit(file: string, patch: CueFields, slot?: number) {
  const stored = storedCues(file)
  if (!stored) return
  const stat = statSync(file, { throwIfNoEntry: false })
  if (!stat) return
  const signature = cueSignature(stat)
  const record: TrackedCues = stored.signature === signature ? stored : { audioSha: '', signature }
  const next = { ...record, ...patch }
  if (patch.hotCues) {
    if (slot !== undefined) {
      next.hotCues = [
        ...(record.hotCues ?? patch.hotCues).filter((c) => c.slot !== slot),
        ...patch.hotCues.filter((c) => c.slot === slot)
      ].sort((a, b) => a.slot - b.slot)
      next.setSyncHotCueEdit = record.setSyncHotCueEdit ?? 'slots'
    } else next.setSyncHotCueEdit = randomUUID()
  }
  const db = getLibraryDb()!
  db.prepare('UPDATE meta SET value=json_set(value, ?, json(?)) WHERE key=?').run(
    '$.cueFiles.' + cuePathKey(file),
    JSON.stringify(next),
    SET_BASE_KEY
  )
  editGeneration++
}
