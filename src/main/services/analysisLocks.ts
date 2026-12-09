import path from 'node:path'
import { EventEmitter } from 'node:events'
import { getLibraryDb, type SqliteDatabase } from '../libraryDb'
import { mainFilePathKey } from '../filePathComparison'
import { getDatabaseRootAbs, isUnderPath } from '../libraryCacheDb/pathResolvers'

export const analysisLockEvents = new EventEmitter()
const activeWrites = new Map<string, Set<Promise<unknown>>>()
const locking = new Map<string, { filePath: string }>()

function storagePath(filePath: string) {
  const root = getDatabaseRootAbs()
  const stored =
    root && isUnderPath(root, filePath) ? path.relative(root, filePath) : path.resolve(filePath)
  return stored.split(path.sep).join('/')
}

// Keep index semantics stable when a library is opened on another operating system.
const lookupColumn =
  process.platform === 'win32' ? 'frkb_file_path_key_mode(file_path, 1)' : 'file_path'
const lookupCondition = `${lookupColumn} = ?`
const lookups = new WeakMap<SqliteDatabase, ReturnType<SqliteDatabase['prepare']>>()
export function isAnalysisLocked(filePath: string): boolean {
  if (!filePath) return false
  if (locking.has(mainFilePathKey(filePath))) return true
  const db = getLibraryDb()
  if (!db) return false
  let lookup = lookups.get(db)
  if (!lookup) {
    lookup = db.prepare(`SELECT 1 FROM track_analysis_locks WHERE ${lookupCondition}`)
    lookups.set(db, lookup)
  }
  return !!lookup.get(mainFilePathKey(storagePath(filePath)))
}

export function listAnalysisLocks(): string[] {
  const db = getLibraryDb()
  if (!db) return []
  const rows = db.prepare('SELECT file_path FROM track_analysis_locks').all() as {
    file_path: string
  }[]
  return rows.map((row) => path.resolve(getDatabaseRootAbs(), row.file_path))
}

const writers = new WeakMap<
  SqliteDatabase,
  { lock: ReturnType<SqliteDatabase['prepare']>; unlock: ReturnType<SqliteDatabase['prepare']> }
>()

export function setStoredAnalysisLock(db: SqliteDatabase, filePath: string, locked: boolean) {
  let statements = writers.get(db)
  if (!statements) {
    statements = {
      lock: db.prepare('INSERT OR IGNORE INTO track_analysis_locks(file_path) VALUES (?)'),
      unlock: db.prepare(`DELETE FROM track_analysis_locks WHERE ${lookupCondition}`)
    }
    writers.set(db, statements)
  }
  const stored = storagePath(filePath)
  if (locked) statements.lock.run(stored)
  else statements.unlock.run(mainFilePathKey(stored))
}

export function hasPendingAnalysisWrite(filePath: string) {
  const key = mainFilePathKey(filePath)
  return locking.has(key) || activeWrites.has(key)
}

// A lock request drains already admitted clears and worker writes before acknowledging the lock.
export async function trackAnalysisWrite<T>(filePath: string, operation: Promise<T>): Promise<T> {
  const key = mainFilePathKey(filePath)
  const writes = activeWrites.get(key) ?? new Set<Promise<unknown>>()
  activeWrites.set(key, writes)
  writes.add(operation)
  try {
    return await operation
  } finally {
    writes.delete(operation)
    if (!writes.size) activeWrites.delete(key)
  }
}

export async function changeAnalysisLocks(
  files: string[],
  locked: boolean,
  cancel: (paths: string[]) => Promise<void>
) {
  const db = getLibraryDb()
  if (!db) throw new Error('Library database unavailable')
  const changed = files.filter((file) => isAnalysisLocked(file) !== locked)
  if (!changed.length) return
  const targets = changed.map((filePath) => ({ filePath }))
  const keys = changed.map((file) => mainFilePathKey(file))
  try {
    if (locked) {
      for (const target of targets) locking.set(mainFilePathKey(target.filePath), target)
      await cancel(changed)
      await Promise.allSettled(keys.flatMap((key) => [...(activeWrites.get(key) ?? [])]))
    }
    if (getLibraryDb() !== db) throw new Error('Library changed')
    db.transaction(() => {
      for (const { filePath } of targets) if (filePath) setStoredAnalysisLock(db, filePath, locked)
    })()
    analysisLockEvents.emit('changed')
  } finally {
    for (const { filePath } of targets) locking.delete(mainFilePathKey(filePath))
  }
}

export function remapAnalysisLock(fromPath: string, toPath: string) {
  const previousKey = mainFilePathKey(fromPath)
  const pending = locking.get(previousKey)
  if (pending) {
    locking.delete(previousKey)
    pending.filePath = toPath
    if (toPath) locking.set(mainFilePathKey(toPath), pending)
    return
  }
  if (!isAnalysisLocked(fromPath)) return
  const db = getLibraryDb()
  if (!db) return
  db.transaction(() => {
    db.prepare(`DELETE FROM track_analysis_locks WHERE ${lookupCondition}`).run(
      mainFilePathKey(storagePath(fromPath))
    )
    if (toPath)
      db.prepare('INSERT OR IGNORE INTO track_analysis_locks(file_path) VALUES (?)').run(
        storagePath(toPath)
      )
  })()
  analysisLockEvents.emit('changed')
}
