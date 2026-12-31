import path from 'node:path'
import { createHash } from 'node:crypto'
import { powerMonitor } from 'electron'
import store from '../store'
import mainWindow from '../window/mainWindow'
import { log } from '../log'
import { invalidateLibraryNodeCache } from '../libraryNodeCache'
import { enqueueCloudWork } from '../curatedLibrarySync/queue'
import { isLibraryRelocatePendingOrActive } from '../services/libraryRelocate/activity'
import { uploadBlobWithResume } from '../curatedLibrarySync/blobTransfer'
import {
  isLibraryMergeMutationLocked,
  tryBeginLibraryMaintenanceMutation
} from '../services/libraryMerge/mutationGate'
import {
  mergeSetSnapshots,
  sameSetValue,
  stableSetJson,
  type SetSyncDecision,
  type SetSyncStatus
} from '../../shared/setLibrarySync'
import { assertSetDiskUnchanged, scanSetLibrary, setDiskSignature, setLocalGuard } from './scan'
import { setSyncRequest, setSyncUserKey } from './api'
import { isSetLibrarySyncEnabled, readSetSyncBase } from './state'
import { applySetSnapshot } from './apply'
import { parseSetSnapshot } from './validation'
import { recoverSetTreeTransaction } from './treeTransaction'
import { resolveSetAnalysis } from './resolveAnalysis'
import { previewSetConflicts } from './conflictPreview'
import { ensureCacheRoot, lockSetCache } from './scanStorage'
import { discardUnpublishedScan, scheduleSetScanCleanup } from './scanCleanup'
import { isPublishedScan, publishSetScan, restoreSetScan, type SetScanCache } from './scanManifest'
import { clearSetDownloads } from './downloadCache'

let controller: AbortController | null = null
let cancelQueued: (() => void) | null = null
let flight: Promise<SetSyncStatus> | null = null
let timer: NodeJS.Timeout | null = null
let cache: SetScanCache | null = null
let suspended = false
const idle = (): SetSyncStatus => ({
  running: false,
  phase: 'idle',
  done: 0,
  total: 0,
  result: 'idle',
  error: '',
  conflicts: [],
  conflictToken: null,
  lastSuccessAt: 0
})
let status = idle()
let statusLibrary = ''
let statusUserKey = ''
const publicStatus = (): SetSyncStatus =>
  status.running && status.conflictToken
    ? { ...status, conflicts: [], conflictToken: null }
    : status

export function getSetLibrarySyncStatus(): SetSyncStatus {
  const key = setSyncUserKey()
  if (statusLibrary !== store.databaseDir || statusUserKey !== key) {
    if (flight) return idle()
    status = idle()
    statusLibrary = store.databaseDir
    statusUserKey = key
  }
  return publicStatus()
}
const update = (patch: Partial<SetSyncStatus>) => {
  status = { ...status, ...patch }
  if (statusLibrary !== store.databaseDir || statusUserKey !== setSyncUserKey()) return
  const win = mainWindow.instance
  if (win && !win.isDestroyed()) win.webContents.send('setLibrarySync/status', publicStatus())
}
export function cancelSetLibrarySync(): void {
  controller?.abort()
  cancelQueued?.()
}
export function clearSetLibrarySyncConflicts(): void {
  if (!status.conflictToken && status.conflicts.length === 0) return
  update({ conflicts: [], conflictToken: null })
}
const cacheCurrent = (entry: SetScanCache | null): entry is SetScanCache => {
  if (!entry || entry.library !== store.databaseDir || entry.key !== setSyncUserKey()) return false
  if (setLocalGuard() !== entry.scan.guard || !isPublishedScan(entry.scan)) return false
  try {
    assertSetDiskUnchanged(entry.scan)
    // assertSetDiskUnchanged already verified all source audio, including duplicate paths.
    for (const [file, stat] of entry.stats) {
      if (!entry.scan.disk.has(file) && setDiskSignature(file) !== stat) return false
    }
    return true
  } catch {
    return false
  }
}

async function loadSyncScan(
  library: string,
  key: string,
  signal: AbortSignal,
  assertContext: () => void,
  rescan: boolean
): Promise<SetScanCache> {
  if (!rescan && cacheCurrent(cache)) return cache
  // A different instance can have changed the tree without touching this process's cache.
  invalidateLibraryNodeCache()
  cache = null
  if (!rescan) {
    const saved = await restoreSetScan(library, key, signal)
    assertContext()
    if (cacheCurrent(saved)) return saved
  }
  const scan = await scanSetLibrary(signal)
  try {
    assertContext()
    const stats = new Map<string, string>()
    for (const file of scan.files.values()) {
      stats.set(file, scan.disk.get(file) ?? setDiskSignature(file))
    }
    const next = { library, key, scan, stats }
    await publishSetScan(next, signal)
    return next
  } catch (error) {
    await discardUnpublishedScan(scan.directory)
    throw error
  }
}

function setSyncErrorMessage(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') return 'SET_SYNC_TIMEOUT'
  if (error && typeof error === 'object') {
    const status =
      'httpStatus' in error ? error.httpStatus : 'statusCode' in error ? error.statusCode : null
    if (status === 401 || status === 403 || status === 429) return `SET_SYNC_HTTP_${status}`
  }
  return error instanceof Error ? error.message : String(error)
}

export function enqueueSetLibrarySync(
  decision?: SetSyncDecision,
  automatic = false
): Promise<SetSyncStatus> {
  if (flight) return flight
  const current = getSetLibrarySyncStatus()
  // 读取开关本身就会重开 SQLite，必须在它之前拦住定时器、系统唤醒和手动请求。
  if (isLibraryRelocatePendingOrActive()) {
    if (!automatic) update({ result: 'failed', error: 'SET_SYNC_BUSY_LIBRARY' })
    return Promise.resolve(publicStatus())
  }
  if (!isSetLibrarySyncEnabled()) return Promise.resolve(current)
  if (
    automatic &&
    current.conflictToken &&
    !current.conflicts.every((c) => c.field.startsWith('hotCue.'))
  )
    return Promise.resolve(current)
  const blocked = !setSyncUserKey()
    ? 'SET_SYNC_USER_KEY_REQUIRED'
    : suspended
      ? 'SET_SYNC_SUSPENDED'
      : isLibraryMergeMutationLocked()
        ? 'SET_SYNC_BUSY_LIBRARY'
        : ''
  if (blocked) {
    if (!automatic) update({ result: 'failed', error: blocked })
    return Promise.resolve(status)
  }
  const library = store.databaseDir
  const key = setSyncUserKey()
  controller = new AbortController()
  const signal = controller.signal
  const cancelled = new Promise<SetSyncStatus>((resolve) => {
    cancelQueued = () => {
      update({ running: false, phase: 'idle', result: 'cancelled', error: '' })
      resolve(status)
    }
  })
  const queued = enqueueCloudWork(async () => {
    if (signal.aborted) return status
    cancelQueued = null
    const assertContext = () => {
      signal.throwIfAborted()
      if (store.databaseDir !== library || setSyncUserKey() !== key || !isSetLibrarySyncEnabled())
        throw new Error('SET_SYNC_CONTEXT_CHANGED')
    }
    const request = (endpoint: 'pull' | 'push', body: Record<string, unknown>) =>
      setSyncRequest(endpoint, body, signal, key, assertContext)
    let pushed = false
    let unlock: (() => void) | undefined
    const synchronize = async (rescan: boolean) => {
      assertContext()
      update({ phase: 'scanning' })
      let releaseMaintenance = tryBeginLibraryMaintenanceMutation()
      if (!releaseMaintenance) throw new Error('SET_SYNC_BUSY_LIBRARY')
      try {
        const root = await ensureCacheRoot(library)
        assertContext()
        // Keep the same lease through recovery, both sync attempts, transfers and apply,
        // including the interval when the in-process maintenance gate is released.
        unlock ??= lockSetCache(root)
        await recoverSetTreeTransaction(library)
        assertContext()
        const entry = await loadSyncScan(library, key, signal, assertContext, rescan)
        const { scan, stats } = entry
        const replaced = cache !== entry
        cache = entry
        await scheduleSetScanCleanup(root, path.basename(scan.directory), replaced)
        assertContext()
        const base = readSetSyncBase(key)
        let cloud = await request('pull', {})
        if (cloud.revision < base.revision) throw new Error('SET_SYNC_CLOUD_HISTORY_CHANGED')
        for (let attempt = 0; attempt < 4; attempt++) {
          assertContext()
          const plan = async (review?: SetSyncDecision) => {
            const merged = mergeSetSnapshots(base, scan.snapshot, cloud, review?.resolution)
            const pending = await resolveSetAnalysis(
              merged,
              base,
              scan,
              cloud,
              key,
              signal,
              assertContext,
              (asset, file) => {
                scan.files.set(asset.sha256, file)
                stats.set(file, setDiskSignature(file))
              },
              (id, field) => review?.choices?.[id + '/' + field] ?? review?.resolution ?? 'cloud'
            )
            return { merged, pending }
          }
          let { merged, pending } = await plan()
          let outstanding: Partial<SetSyncStatus> | undefined
          if (merged.conflicts.length) {
            const onlyPads = merged.conflicts.every((c) => c.field.startsWith('hotCue.'))
            const identity = onlyPads
              ? { conflicts: merged.conflicts, bases: [...pending].map(([id, p]) => [id, p.base]) }
              : { base, local: scan.snapshot, cloud }
            const conflictToken = createHash('sha256')
              .update(stableSetJson({ library, key, identity }))
              .digest('hex')
            if (decision?.conflictToken === conflictToken) {
              const reviewed = await plan(decision)
              merged = reviewed.merged
              pending.clear()
            } else {
              outstanding = {
                result: 'conflicts',
                conflicts: previewSetConflicts(merged.conflicts, base, scan.snapshot, cloud),
                conflictToken,
                error: decision ? 'SET_SYNC_CONFLICTS_CHANGED' : ''
              }
              if (!onlyPads) {
                update(outstanding)
                return status
              }
              // Hold only the disputed recordings at their respective three-way inputs.
              const remote = new Map(cloud.items.map((item) => [item.id, item.analysis]))
              for (const item of merged.snapshot.items)
                if (pending.has(item.id)) item.analysis = remote.get(item.id)!
            }
          }
          const target = parseSetSnapshot(merged.snapshot)
          const content = (s: typeof target) => ({ nodes: s.nodes, items: s.items })
          const upload = !sameSetValue(content(target), content(cloud))
          const withPendingAnalysis = (snapshot: typeof target, side: 'local' | 'base') =>
            pending.size
              ? {
                  ...snapshot,
                  items: snapshot.items.map((item) =>
                    pending.has(item.id) ? { ...item, analysis: pending.get(item.id)![side] } : item
                  )
                }
              : snapshot
          const localChange = !sameSetValue(
            content(withPendingAnalysis(target, 'local')),
            content(scan.snapshot)
          )
          if (
            outstanding &&
            !upload &&
            !localChange &&
            sameSetValue(withPendingAnalysis(target, 'base'), base)
          ) {
            update(outstanding)
            return status
          }
          if (upload) {
            const required = new Map(
              target.items.flatMap((i) =>
                [i.audio, i.analysis, i.waveform]
                  .filter((a) => a !== null)
                  .map((a) => [a.sha256, a] as const)
              )
            )
            const cloudAssets = new Set(
              cloud.items.flatMap((i) =>
                [i.audio, i.analysis, i.waveform].filter((a) => a !== null).map((a) => a.sha256)
              )
            )
            const assets = [...required.values()].filter((a) => !cloudAssets.has(a.sha256))
            update({ phase: 'uploading', done: 0, total: assets.length })
            for (const [index, asset] of assets.entries()) {
              assertContext()
              const source = scan.files.get(asset.sha256)
              if (!source) throw new Error('SET_SYNC_LOCAL_ASSET_MISSING')
              if (stats.get(source) !== setDiskSignature(source))
                throw new Error('SET_SYNC_LOCAL_CHANGED')
              await uploadBlobWithResume({
                ...asset,
                filePath: source,
                scope: 'set',
                signal,
                userKey: key,
                throwIfCancelled: assertContext
              })
              update({ done: index + 1 })
            }
            assertContext()
            if (!cacheCurrent(entry)) throw new Error('SET_SYNC_LOCAL_CHANGED')
            try {
              cloud = await request('push', { ...target, baseRevision: cloud.revision })
              pushed = true
            } catch (error) {
              if (error instanceof Error && error.message === 'SET_SYNC_REVISION_CONFLICT') {
                assertContext()
                cloud = await request('pull', {})
                if (cloud.revision < base.revision)
                  throw new Error('SET_SYNC_CLOUD_HISTORY_CHANGED', { cause: error })
                continue
              }
              throw error
            }
          }
          assertContext()
          update({ phase: 'downloading', done: 0, total: target.items.length })
          releaseMaintenance()
          releaseMaintenance = null
          await applySetSnapshot(
            scan,
            withPendingAnalysis(upload ? cloud : target, 'local'),
            key,
            signal,
            (done, total) =>
              update({ done, total, phase: done === total ? 'applying' : 'downloading' }),
            assertContext,
            {
              releaseBusyTracks: !automatic,
              ...(pending.size
                ? { baseSnapshot: withPendingAnalysis(upload ? cloud : target, 'base') }
                : {})
            }
          )
          if (!signal.aborted && !outstanding) await clearSetDownloads(scan.directory, key)
          if (outstanding) {
            update(outstanding)
            return status
          }
          update({
            result: pushed || localChange ? 'success' : 'unchanged',
            conflicts: [],
            conflictToken: null,
            lastSuccessAt: Date.now()
          })
          return status
        }
        throw new Error('SET_SYNC_REVISION_CONFLICT')
      } finally {
        releaseMaintenance?.()
      }
    }
    try {
      try {
        return await synchronize(false)
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'SET_SYNC_LOCAL_CHANGED') throw error
        return await synchronize(true)
      }
    } catch (error) {
      if (signal.aborted) update({ result: 'cancelled', error: '' })
      else {
        update({ result: 'failed', error: setSyncErrorMessage(error) })
        log.error('[setLibrarySync] sync failed', error)
      }
      return status
    } finally {
      unlock?.()
      update({ running: false, phase: 'idle' })
    }
  })
  flight = Promise.race([queued, cancelled])
    .then(() => status)
    .finally(() => {
      flight = null
      controller = null
      cancelQueued = null
    })
  update({
    running: true,
    phase: 'queued',
    result: 'idle',
    error: '',
    done: 0,
    total: 0
  })
  return flight
}

export function startSetLibrarySync(): void {
  if (timer) return
  timer = setInterval(() => {
    void enqueueSetLibrarySync(undefined, true)
  }, 15_000)
  timer.unref()
  powerMonitor.on('suspend', () => {
    suspended = true
    cancelSetLibrarySync()
  })
  powerMonitor.on('resume', () => {
    suspended = false
    void enqueueSetLibrarySync(undefined, true)
  })
}
export function stopSetLibrarySync(): void {
  cancelSetLibrarySync()
  if (!flight) cache = null
  if (timer) clearInterval(timer)
  timer = null
}
