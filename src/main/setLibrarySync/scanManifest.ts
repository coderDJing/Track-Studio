import { createHash } from 'node:crypto'
import path from 'node:path'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { getLibraryDb, getMetaValue, isCurrentLibraryDb, setMetaValue } from '../libraryDb'
import store from '../store'
import { parseSetSnapshot } from './validation'
import { readSetTree, setLocalGuard, type SetLocalItem, type SetLocalScan } from './scan'
import { readTrackedCueFiles } from './trackedCues'
import { SET_SCAN_REFERENCE } from './generation'
import { cacheRoot, SCAN_MANIFEST, publishedScanName } from './scanStorage'

export type SetScanCache = {
  library: string
  key: string
  scan: SetLocalScan
  stats: Map<string, string>
}

type Manifest = {
  snapshot: SetLocalScan['snapshot']
  files: [string, string][]
  disk: [string, string][]
  records: [string, SetLocalItem][]
  stats: [string, string][]
}

export function isPublishedScan(scan: SetLocalScan): boolean {
  const db = getLibraryDb()
  return !!db && publishedScanName(db) === path.basename(scan.directory)
}

// Bind the exact bytes to the local DB, library location, account and legacy per-file
// Cue edits. Neither the user key nor a process-specific generation is written to disk.
function reference(directory: string, key: string, bytes: Buffer): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([directory, key, readTrackedCueFiles()]))
    .update(bytes)
    .digest('hex')
  return path.basename(directory) + ':' + digest
}

export async function publishSetScan(cache: SetScanCache, signal: AbortSignal): Promise<void> {
  const { scan, library, key } = cache
  const db = getLibraryDb()
  if (!db || store.databaseDir !== library) throw new Error('SET_SYNC_CONTEXT_CHANGED')
  const manifest: Manifest = {
    snapshot: scan.snapshot,
    files: [...scan.files],
    disk: [...scan.disk],
    records: [...scan.records],
    stats: [...cache.stats]
  }
  const bytes = Buffer.from(JSON.stringify(manifest))
  const value = reference(scan.directory, key, bytes)
  await writeFile(path.join(scan.directory, SCAN_MANIFEST), bytes, { flag: 'wx', signal })
  signal.throwIfAborted()
  if (!isCurrentLibraryDb(db) || store.databaseDir !== library)
    throw new Error('SET_SYNC_CONTEXT_CHANGED')
  // A crash before this commit only leaves an unpublished directory. A racing writer
  // either changes the guard before publication or invalidates the reference afterwards.
  db.transaction(() => {
    if (setLocalGuard() !== scan.guard) throw new Error('SET_SYNC_LOCAL_CHANGED')
    setMetaValue(db, SET_SCAN_REFERENCE, value)
  }).immediate()
}

export async function restoreSetScan(
  library: string,
  key: string,
  signal: AbortSignal
): Promise<SetScanCache | null> {
  const db = getLibraryDb()
  if (!db || store.databaseDir !== library) throw new Error('SET_SYNC_CONTEXT_CHANGED')
  const guard = setLocalGuard()
  const name = publishedScanName(db)
  if (!name) return null
  const directory = path.join(cacheRoot(library), name)
  const file = path.join(directory, SCAN_MANIFEST)
  try {
    if (!(await lstat(directory)).isDirectory() || !(await lstat(file)).isFile()) return null
    const bytes = await readFile(file, { signal })
    if (!isCurrentLibraryDb(db) || library !== store.databaseDir || guard !== setLocalGuard())
      return null
    if (reference(directory, key, bytes) !== getMetaValue(db, SET_SCAN_REFERENCE)) return null
    // Only deserialize after verifying the DB-bound digest. Rebuild tree paths from
    // the current library. The engine checks every source and output stat before reuse.
    const data: Manifest = JSON.parse(bytes.toString('utf8'))
    const scan: SetLocalScan = {
      ...readSetTree(),
      snapshot: parseSetSnapshot(data.snapshot),
      files: new Map(data.files),
      records: new Map(data.records),
      disk: new Map(data.disk),
      directory,
      guard
    }
    return { library, key, scan, stats: new Map(data.stats) }
  } catch {
    signal.throwIfAborted()
    // A missing, incomplete or damaged manifest is disposable.
    return null
  }
}
