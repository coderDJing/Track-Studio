import { watch, type FSWatcher } from 'node:fs'
import { lstat, opendir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { SUPPORTED_AUDIO_FORMATS } from '../../../shared/audioFormats'
import type { AutoImportFile } from '../../../shared/autoImport'
import { mainFilePathKey } from '../../filePathComparison'

type ScanError = 'offline' | 'overlap' | 'invalid-folder'
type WatchParams = {
  root: string
  databaseDir: string
  recursive: boolean
  extensions: () => string[]
  onScan: (files: AutoImportFile[], initial: boolean) => void
  onError: (code: ScanError) => void
}

const STABLE_MS = 5000
const DEBOUNCE_MS = 450
const POLL_MS = 30000
const audio = new Set(SUPPORTED_AUDIO_FORMATS.map((format) => '.' + format))
const validAbsolute = (value: string) =>
  typeof value === 'string' &&
  !value.includes('\0') &&
  path.isAbsolute(value) &&
  !value.split(/[\\/]/).includes('..') &&
  (process.platform !== 'win32' ||
    /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/.?][^\\/]*[\\/][^\\/]+)/i.test(value))

const samePath = (left: string, right: string) =>
  mainFilePathKey(path.resolve(left)) === mainFilePathKey(path.resolve(right))

function inside(parent: string, child: string) {
  const relative = path.relative(parent, child)
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

const isVolumeRoot = (folder: string) =>
  samePath(folder, path.parse(folder).root) ||
  (process.platform === 'darwin' && (folder === '/Volumes' || path.dirname(folder) === '/Volumes'))

function checkOverlap(folder: string, database: string) {
  if (inside(folder, database) || inside(database, folder)) throw new Error('overlap')
}

export async function validateWatchRoot(folder: string, databaseDir: string): Promise<string> {
  if (!validAbsolute(folder) || isVolumeRoot(path.resolve(folder)))
    throw new Error('invalid-folder')
  if (!validAbsolute(databaseDir)) throw new Error('offline')
  checkOverlap(folder, databaseDir)
  // Also check real paths: either side can be reached via a junction or a symlink.
  try {
    const [root, database, info] = await Promise.all([
      realpath(folder),
      realpath(databaseDir),
      lstat(path.resolve(folder))
    ])
    checkOverlap(root, database)
    if (!info.isDirectory() || info.isSymbolicLink() || isVolumeRoot(root)) {
      throw new Error('invalid-folder')
    }
    return root
  } catch (error) {
    if (error instanceof Error && ['overlap', 'invalid-folder'].includes(error.message)) throw error
    throw new Error('offline', { cause: error })
  }
}

function ignored(name: string) {
  return (
    name.startsWith('.') ||
    name.startsWith('~') ||
    /^(?:incomplete~|\$recycle\.bin$|system volume information$)/i.test(name) ||
    /\.(?:tmp|temp|part|partial|download|crdownload|filepart|aria2)(?:\.|$)/i.test(name)
  )
}

async function inspectFile(filePath: string): Promise<AutoImportFile | null> {
  const info = await lstat(filePath, { bigint: true })
  if (!info.isFile() || info.size <= 0n) return null
  return {
    path: filePath,
    revision: JSON.stringify(
      [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String)
    ),
    size: Number(info.size),
    mtimeMs: Number(info.mtimeNs) / 1e6
  }
}

// Never trust the path, revision or scope of a previously displayed item at import time.
export async function matchesDiscoveredFile(
  file: AutoImportFile,
  root: string,
  recursive: boolean
): Promise<boolean> {
  try {
    if (
      !validAbsolute(file.path) ||
      !validAbsolute(root) ||
      isVolumeRoot(root) ||
      !inside(root, file.path)
    )
      return false
    const parts = path.relative(root, file.path).split(path.sep)
    if (
      (!recursive && parts.length !== 1) ||
      parts.some(ignored) ||
      !audio.has(path.extname(file.path).toLowerCase())
    )
      return false
    if (!samePath(root, await realpath(root))) return false
    let parent = root
    for (const name of parts.slice(0, -1)) {
      parent = path.join(parent, name)
      if (!(await lstat(parent)).isDirectory()) return false
    }
    const current = await inspectFile(file.path)
    return (
      !!current &&
      current.size === file.size &&
      current.mtimeMs === file.mtimeMs &&
      current.revision === file.revision &&
      samePath(file.path, await realpath(file.path))
    )
  } catch {
    return false
  }
}

async function collect(params: WatchParams, closed: () => boolean) {
  const configured = new Set(
    params.extensions().map((ext) => '.' + ext.trim().toLowerCase().replace(/^\./, ''))
  )
  const files = new Map<string, AutoImportFile>()
  const folders = [params.root]
  while (folders.length && !closed()) {
    const folder = folders.pop()!
    try {
      // Recheck directory entries when descending. Never walk an alias into the library.
      if (!samePath(folder, await realpath(folder))) {
        if (samePath(folder, params.root)) throw new Error('invalid-folder')
        continue
      }
      const entries = await opendir(folder)
      const pending: string[] = []
      const flush = async () => {
        const batch = await Promise.all(
          pending.splice(0).map(async (filePath) => {
            try {
              return await inspectFile(filePath)
            } catch (error) {
              if (skippable(error)) return null
              throw error
            }
          })
        )
        for (const item of batch) if (item) files.set(mainFilePathKey(item.path), item)
      }
      for await (const entry of entries) {
        if (closed()) return files
        if (entry.isSymbolicLink() || ignored(entry.name)) continue
        if (entry.isDirectory()) {
          if (params.recursive) folders.push(path.join(folder, entry.name))
          continue
        }
        const ext = path.extname(entry.name).toLowerCase()
        if (!entry.isFile() || !audio.has(ext) || !configured.has(ext)) continue
        pending.push(path.join(folder, entry.name))
        if (pending.length === 8) await flush()
      }
      if (pending.length) await flush()
    } catch (error) {
      if (samePath(folder, params.root) || !skippable(error)) throw error
    }
  }
  return files
}

function skippable(error: unknown) {
  return (
    error instanceof Error &&
    'code' in error &&
    ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EBUSY'].includes(String(error.code))
  )
}

type Observation = { revision: string; readyAt: number }
export function watchDownloads(params: WatchParams) {
  let closed = false
  let active = false
  let refreshRequested = false
  let watcher: FSWatcher | undefined
  let watchIdentity = ''
  let timer: NodeJS.Timeout | undefined
  let deadline = Infinity
  let eventDue = Infinity
  let burstLimit = Infinity
  let problem: ScanError | undefined
  const observations = new Map<string, Observation>()
  let readyAt = Infinity
  let republish = false
  let published: Map<string, AutoImportFile> | undefined
  let pollMs = POLL_MS

  // Use one timer for events, stability checks, manual refreshes and periodic scans.
  // A long download may produce an event storm but cannot starve the other deadlines.
  function arm() {
    if (active || closed) return
    clearTimeout(timer)
    timer = setTimeout(
      () => {
        timer = undefined
        deadline = eventDue = burstLimit = Infinity
        void run()
      },
      Math.max(0, Math.min(deadline, eventDue) - Date.now())
    )
    timer.unref()
  }

  function schedule(ms: number) {
    if (closed) return
    deadline = Math.min(deadline, Date.now() + ms)
    arm()
  }

  function changedOnDisk() {
    if (closed) return
    const now = Date.now()
    if (eventDue === Infinity) burstLimit = now + 2000
    eventDue = Math.min(burstLimit, now + DEBOUNCE_MS)
    arm()
  }

  function stopWatching() {
    watcher?.close()
    watcher = undefined
  }

  function ensureWatching(identity: string) {
    if (watcher && watchIdentity === identity) return
    stopWatching()
    watchIdentity = identity
    try {
      const next = watch(
        params.root,
        { recursive: params.recursive, persistent: false },
        changedOnDisk
      )
      watcher = next
      next.on('error', () => {
        if (watcher !== next || closed) return
        stopWatching()
        schedule(DEBOUNCE_MS)
      })
    } catch {
      // Network volumes need not support change events. Polling remains active.
      watcher = undefined
    }
  }

  function publish(files: Map<string, AutoImportFile>, force: boolean) {
    const now = Date.now()
    // After reconnecting, avoid publishing a transient empty snapshot while all
    // observed revisions are still waiting for their second sample.
    if (readyAt === Infinity) readyAt = files.size ? now + STABLE_MS : now
    const initial = !published
    const stable = new Map<string, AutoImportFile>()
    let next = Infinity
    for (const [key, file] of files) {
      let item = observations.get(key)
      if (item?.revision !== file.revision) {
        item = { revision: file.revision, readyAt: now + STABLE_MS }
        observations.set(key, item)
      }
      // A long directory walk can let a late arrival settle before the first
      // callback. Defer it to the next scan so it cannot join the initial inventory.
      if (item.readyAt <= now && (!initial || item.readyAt <= readyAt)) stable.set(key, file)
      else next = Math.min(next, item.readyAt)
    }
    for (const key of observations.keys()) if (!files.has(key)) observations.delete(key)
    if (now < readyAt) next = Math.min(next, readyAt)
    if (next < Infinity) schedule(next - now)
    if (now < readyAt) return
    let changed = !published || published.size !== stable.size
    if (!changed)
      for (const [key, item] of stable) {
        if (published?.get(key)?.revision !== item.revision) {
          changed = true
          break
        }
      }
    pollMs = changed || force ? POLL_MS : Math.min(pollMs * 2, 300000)
    if (!changed && !force) return
    published = stable
    params.onScan([...stable.values()], initial)
  }

  async function run() {
    active = true
    const force = refreshRequested
    refreshRequested = false
    try {
      const canonical = await validateWatchRoot(params.root, params.databaseDir)
      if (!samePath(canonical, params.root)) throw new Error('invalid-folder')
      const current = await stat(canonical, { bigint: true })
      if (closed) return
      ensureWatching(String(current.dev) + ':' + String(current.ino))
      const files = await collect(params, () => closed)
      if (closed) return
      const end = await lstat(canonical, { bigint: true })
      if (!end.isDirectory() || end.ino !== current.ino || end.dev !== current.dev)
        throw new Error('offline')
      if (closed) return
      republish ||= !!problem
      problem = undefined
      publish(files, force || republish)
      if (Date.now() >= readyAt) republish = false
    } catch (error) {
      if (closed) return
      stopWatching()
      observations.clear()
      readyAt = Infinity
      const code =
        error instanceof Error &&
        (error.message === 'invalid-folder' || error.message === 'overlap')
          ? error.message
          : 'offline'
      pollMs = problem ? Math.min(pollMs * 2, 120000) : STABLE_MS
      if (problem !== code) {
        problem = code
        params.onError(code)
      }
    } finally {
      active = false
      schedule(pollMs)
    }
  }

  void run()
  return {
    close() {
      closed = true
      stopWatching()
      clearTimeout(timer)
      observations.clear()
      published = undefined
    },
    refresh() {
      refreshRequested = true
      schedule(0)
    }
  }
}
