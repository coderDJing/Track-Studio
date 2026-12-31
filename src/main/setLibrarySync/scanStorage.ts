import path from 'node:path'
import { lstatSync } from 'node:fs'
import { lstat, mkdir } from 'node:fs/promises'
import Database from 'better-sqlite3'
import type { SqliteDatabase } from '../libraryDb'
import { SET_SCAN_REFERENCE } from './generation'

export const LEGACY_SCAN_NAME = /^scan-[a-zA-Z0-9]{6}$/
export const SCAN_NAME = /^scan-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export const SCAN_LOCK = 'sync.lock'
export const SCAN_MANIFEST = 'manifest.json'

export function publishedScanName(db: SqliteDatabase): string | null {
  const row = db
    .prepare<{ value: string }>('SELECT value FROM meta WHERE key = ?')
    .get(SET_SCAN_REFERENCE)
  const name = row?.value.split(':')[0]
  return name && SCAN_NAME.test(name) ? name : null
}

export function cacheRoot(library: string): string {
  if (!path.isAbsolute(library)) throw new Error('SET_SYNC_LIBRARY_NOT_READY')
  return path.join(library, '.set-sync-cache')
}

export async function ensureCacheRoot(library: string): Promise<string> {
  const root = cacheRoot(library)
  // Never recreate a library that was moved while a request was queued.
  await mkdir(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error
  })
  if (!(await lstat(root)).isDirectory()) throw new Error('SET_SYNC_INVALID_CACHE')
  return root
}

// SQLite's OS lock is released even on a crash. This empty file never holds library
// data and is never unlinked. Do not hold a transaction on the library during network I/O.
export function lockSetCache(root: string): () => void {
  const file = path.join(root, SCAN_LOCK)
  if (!lstatSync(root).isDirectory()) throw new Error('SET_SYNC_INVALID_CACHE')
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.size !== 0))
    throw new Error('SET_SYNC_INVALID_CACHE')
  const db = new Database(file, { timeout: 0 })
  try {
    db.exec('BEGIN IMMEDIATE')
  } catch (error) {
    db.close()
    if (error && typeof error === 'object' && 'code' in error && error.code === 'SQLITE_BUSY')
      throw new Error('SET_SYNC_BUSY_LIBRARY', { cause: error })
    throw error
  }
  return () => db.close()
}
