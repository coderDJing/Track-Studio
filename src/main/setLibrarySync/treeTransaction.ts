import fs from 'fs-extra'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getLibraryDb, initLibraryDb, getMetaValue, setMetaValue } from '../libraryDb'
import { getCoreFsDirName } from '../coreLibraries'
import store from '../store'
import { invalidateLibraryNodeCache } from '../libraryNodeCache'
import type { SetLocalScan } from './scan'
import { cacheRoot, lockSetCache, publishedScanName } from './scanStorage'
import { scheduleSetScanCleanup } from './scanCleanup'
import { SET_SYNC_ROOT, sameSetValue, type SetSyncSnapshot } from '../../shared/setLibrarySync'

type Action =
  { kind: 'move'; from: string; to: string } | { kind: 'create'; dir: string; uuid?: string }
type Journal = { id: string; actions: Action[] }
const COMMITTED = 'set_library_sync_tree_transaction_v1'

function saveJournal(file: string, journal: Journal): void {
  const temporary = `${file}.tmp`
  fs.writeJsonSync(temporary, journal)
  fs.renameSync(temporary, file)
}

function rollback(file: string, journal: Journal): void {
  for (let action = journal.actions.at(-1); action; action = journal.actions.at(-1)) {
    if (action.kind === 'move') {
      const from = fs.lstatSync(action.from, { throwIfNoEntry: false })
      const to = fs.lstatSync(action.to, { throwIfNoEntry: false })
      if (
        (from && to) ||
        (!from && !to) ||
        (from && !from.isDirectory()) ||
        (to && !to.isDirectory())
      )
        throw new Error('SET_SYNC_RECOVERY_DIRECTORY_COLLISION')
      if (to) {
        fs.mkdirSync(path.dirname(action.from), { recursive: true })
        fs.renameSync(action.to, action.from)
      }
    } else {
      const dir = fs.lstatSync(action.dir, { throwIfNoEntry: false })
      if (dir) {
        if (!dir.isDirectory()) throw new Error('SET_SYNC_RECOVERY_DIRECTORY_COLLISION')
        const entries = fs.readdirSync(action.dir)
        if (!entries.every((name) => name === '.frkb.uuid'))
          throw new Error('SET_SYNC_RECOVERY_DIRECTORY_NOT_EMPTY')
        if (entries.length) {
          const marker = path.join(action.dir, '.frkb.uuid')
          if (
            !fs.lstatSync(marker).isFile() ||
            (action.uuid && fs.readFileSync(marker, 'utf8').trim() !== action.uuid)
          )
            throw new Error('SET_SYNC_RECOVERY_DIRECTORY_COLLISION')
          fs.unlinkSync(marker)
        }
        fs.rmdirSync(action.dir)
      }
    }
    // A second recovery resumes here even when a later move is blocked.
    journal.actions.pop()
    saveJournal(file, journal)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const isUuid = (uuid: unknown): uuid is string =>
  typeof uuid === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(uuid)

/** Also retire old scans for libraries where automatic sync is now disabled. */
export async function initializeSetSyncCache(library: string): Promise<void> {
  const root = cacheRoot(library)
  if (!fs.existsSync(root)) return
  let unlock: () => void
  try {
    unlock = lockSetCache(root)
  } catch (error) {
    // Never roll back another instance's live transaction. Without a journal,
    // a busy or read-only cache only defers housekeeping.
    if (fs.existsSync(path.join(root, 'tree-journal.json'))) throw error
    return
  }
  try {
    await recoverSetTreeTransaction(library)
    const db = initLibraryDb(library)
    if (db) await scheduleSetScanCleanup(root, publishedScanName(db))
  } finally {
    unlock()
  }
}

export async function recoverSetTreeTransaction(libraryDir = store.databaseDir): Promise<void> {
  if (!libraryDir) return
  const root = path.join(libraryDir, '.set-sync-cache')
  const file = path.join(root, 'tree-journal.json')
  if (!fs.existsSync(file)) return
  const journal: unknown = fs.readJSONSync(file)
  const setRoot = path.join(libraryDir, 'library', getCoreFsDirName('SetLibrary'))
  const inside = (value: unknown, dir: string): value is string =>
    typeof value === 'string' &&
    path.isAbsolute(value) &&
    path.resolve(value).startsWith(path.resolve(dir) + path.sep)
  const validAction = (action: unknown): action is Action => {
    if (!isRecord(action)) return false
    if (action.kind === 'move') {
      return (
        (inside(action.from, setRoot) && inside(action.to, root)) ||
        (inside(action.from, root) && inside(action.to, setRoot))
      )
    }
    return (
      action.kind === 'create' &&
      inside(action.dir, setRoot) &&
      (action.uuid === undefined || isUuid(action.uuid))
    )
  }
  if (
    !isRecord(journal) ||
    !isUuid(journal.id) ||
    !Array.isArray(journal.actions) ||
    !journal.actions.every(validAction)
  )
    throw new Error('SET_SYNC_INVALID_RECOVERY_JOURNAL')
  const db = initLibraryDb(libraryDir)
  if (!db) throw new Error('SET_SYNC_LIBRARY_NOT_READY')
  if (getMetaValue(db, COMMITTED) !== journal.id)
    rollback(file, { id: journal.id, actions: journal.actions })
  fs.unlinkSync(file)
  invalidateLibraryNodeCache()
}

/** Filesystem changes and SQLite writes share a recoverable journal; no await enters the commit. */
export function commitSetTree(
  local: SetLocalScan,
  target: SetSyncSnapshot,
  writeDatabase: () => void
): void {
  const db = getLibraryDb()
  if (!db) throw new Error('SET_SYNC_LIBRARY_NOT_READY')
  if (sameSetValue(local.snapshot.nodes, target.nodes)) {
    db.transaction(writeDatabase)()
    return
  }
  const journal: Journal = { id: randomUUID(), actions: [] }
  const root = path.dirname(local.directory)
  const journalPath = path.join(root, 'tree-journal.json')
  const backup = path.join(root, `tree-${journal.id}`)
  fs.mkdirSync(backup)
  const save = () => saveJournal(journalPath, journal)
  const move = (from: string, to: string) => {
    if (fs.existsSync(to)) throw new Error('SET_SYNC_DIRECTORY_COLLISION')
    journal.actions.push({ kind: 'move', from, to })
    save()
    fs.renameSync(from, to)
  }
  try {
    save()
    // Detach children first so retained directories keep their own files and UUID marker.
    for (const n of [...local.snapshot.nodes].sort(
      (a, b) => local.nodePaths.get(b.id)!.length - local.nodePaths.get(a.id)!.length
    )) {
      move(local.nodePaths.get(n.id)!, path.join(backup, n.id))
    }
    const paths = new Map([[SET_SYNC_ROOT, local.rootPath]])
    const pending = [...target.nodes]
    while (pending.length) {
      const index = pending.findIndex((n) => paths.has(n.parentId))
      if (index < 0) throw new Error('SET_SYNC_INVALID_TOPOLOGY')
      const n = pending.splice(index, 1)[0]
      const dest = path.join(paths.get(n.parentId)!, n.name)
      if (n.parentId === SET_SYNC_ROOT && n.name.toLowerCase() === '__set_custody__')
        throw new Error('SET_SYNC_RESERVED_NAME')
      const saved = path.join(backup, n.id)
      if (fs.existsSync(saved)) move(saved, dest)
      else {
        if (fs.existsSync(dest)) throw new Error('SET_SYNC_DIRECTORY_COLLISION')
        journal.actions.push({ kind: 'create', dir: dest, uuid: n.id })
        save()
        fs.mkdirSync(dest)
        fs.writeFileSync(path.join(dest, '.frkb.uuid'), n.id)
      }
      paths.set(n.id, dest)
    }
    db.transaction(() => {
      writeDatabase()
      setMetaValue(db, COMMITTED, journal.id)
      if (getMetaValue(db, COMMITTED) !== journal.id) throw new Error('SET_SYNC_STATE_WRITE_FAILED')
    })()
  } catch (error) {
    rollback(journalPath, journal)
    fs.rmSync(journalPath, { force: true })
    throw error
  }
  // Deleted containers stay in the recovery directory; source audio is never removed here.
  fs.unlinkSync(journalPath)
  invalidateLibraryNodeCache()
}
