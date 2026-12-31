import path from 'node:path'
import type { Stats } from 'node:fs'
import fs, { lstat, readdir, rmdir } from 'node:fs/promises'
import { hashFileSha256 } from '../curatedLibrarySync/hashFile'
import { LEGACY_SCAN_NAME, SCAN_MANIFEST, SCAN_NAME } from './scanStorage'

const WAVE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.frkbwave$/
const SHA = /^[0-9a-f]{64}$/
const HOUR = 60 * 60 * 1000
const lastCheck = new Map<string, number>()
const sameEntry = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino

async function hasJournal(root: string) {
  for (const file of ['tree-journal.json', 'tree-journal.json.tmp']) {
    try {
      await lstat(path.join(root, file))
      return true
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'))
        throw error
    }
  }
  return false
}

// Never use recursive removal here. Reject links, unrecognized contents and recently
// modified legacy workspaces. Old clients used SHA names for incomplete Range downloads
// too, so only reclaim legacy SHA files whose contents prove they are complete.
async function reclaim(root: string, name: string, originalRoot: Stats): Promise<void> {
  const legacy = LEGACY_SCAN_NAME.test(name)
  if (path.basename(root) !== '.set-sync-cache' || (!legacy && !SCAN_NAME.test(name))) return
  const stillHere = async (folder: string, original: Stats) => {
    const current = await lstat(folder)
    return current.isDirectory() && sameEntry(current, original)
  }
  if (!(await stillHere(root, originalRoot))) return
  const directory = path.join(root, name)
  const cutoff = legacy ? Date.now() - 24 * HOUR : Infinity
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.mtimeMs > cutoff || (await hasJournal(root))) return
  const files: string[] = []
  const analysis = path.join(directory, 'analysis')
  let waveDir: Stats | undefined
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name === 'analysis') {
      const subdir = await lstat(analysis)
      if (!subdir.isDirectory() || subdir.mtimeMs > cutoff) return
      waveDir = subdir
      for (const wave of await readdir(analysis, { withFileTypes: true })) {
        if (!wave.isFile() || !WAVE.test(wave.name)) return
        files.push(path.join(analysis, wave.name))
      }
    } else if (
      entry.isFile() &&
      (SHA.test(entry.name) || (!legacy && entry.name === SCAN_MANIFEST))
    ) {
      files.push(path.join(directory, entry.name))
    } else return
  }
  const complete = new Map<string, Stats>()
  for (const file of files) {
    const info = await lstat(file)
    if (!info.isFile() || info.nlink !== 1 || info.mtimeMs > cutoff) return
    const sha = path.basename(file)
    if (legacy && SHA.test(sha) && (await hashFileSha256(file)) !== sha) continue
    complete.set(file, info)
  }
  if (
    !(await stillHere(root, originalRoot)) ||
    !(await stillHere(directory, stat)) ||
    (waveDir && !(await stillHere(analysis, waveDir))) ||
    (await lstat(directory)).mtimeMs !== stat.mtimeMs ||
    (await hasJournal(root))
  )
    return
  // One asynchronous unlink at a time. An occupied file or a newly arrived entry is
  // left for the next pass, never promoted to a sync failure.
  for (const [file, before] of complete) {
    const current = await lstat(file)
    if (
      !current.isFile() ||
      current.nlink !== 1 ||
      !sameEntry(current, before) ||
      current.size !== before.size ||
      current.ctimeMs !== before.ctimeMs ||
      current.mtimeMs !== before.mtimeMs
    )
      return
    // A single busy file should not pin all the other waves in a large scan.
    await fs.unlink(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EBUSY' && error.code !== 'EPERM' && error.code !== 'EACCES') throw error
    })
  }
  if (waveDir) await rmdir(analysis)
  if (complete.size === files.length) await rmdir(directory)
}

const pending = new Map<string, Stats>()
let drain: Promise<void> | undefined

function enqueue(directory: string, root: Stats) {
  pending.set(directory, root)
  if (drain) return
  drain = (async () => {
    for (const [candidate, originalRoot] of pending) {
      try {
        await reclaim(path.dirname(candidate), path.basename(candidate), originalRoot)
      } catch {
        // Permission, sharing and removal races are retried on the next inventory.
      }
      pending.delete(candidate)
    }
    drain = undefined
  })()
}

export function waitForSetScanCleanup(): Promise<void> {
  return drain ?? Promise.resolve()
}

export async function discardUnpublishedScan(directory: string): Promise<void> {
  const root = await lstat(path.dirname(directory)).catch(() => null)
  if (root?.isDirectory()) enqueue(directory, root)
}

// Capture candidates under the per-library lock. Only the published UUID can ever
// be reopened. Superseded UUIDs are never issued again, even if another process
// starts a sync while the background queue is draining.
export async function scheduleSetScanCleanup(
  root: string,
  keep: string | null,
  force = false
): Promise<void> {
  const due = Date.now() - (lastCheck.get(root) ?? 0) >= HOUR
  if (!force && !due) return
  try {
    const originalRoot = await lstat(root)
    if (!originalRoot.isDirectory() || (await hasJournal(root))) return
    const entries = await readdir(root, { withFileTypes: true })
    if (due) lastCheck.set(root, Date.now())
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === keep) continue
      if (SCAN_NAME.test(entry.name) || (due && LEGACY_SCAN_NAME.test(entry.name)))
        enqueue(path.join(root, entry.name), originalRoot)
    }
  } catch {
    // Cache maintenance is opportunistic, including on read-only or unplugged media.
  }
}
