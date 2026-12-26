import { isMainThread, Worker } from 'node:worker_threads'
import { receiveCacheError } from '../caughtError'
import { getLibraryDb } from '../libraryDb'
import store from '../store'
import { resolveMainWorkerPath } from '../workerPath'
import { SetPackageError, type SetPackageAssetEntry } from './setPackage/manifest'
import type { updateSongCacheEntry } from './songCacheMaintenance'
import type { buildPersistedWaveformView, PersistedWaveformRequest } from './persistedWaveform'
import type { ExportTrackWaveformsParams } from './setPackage/waveformTransfer'
import type { TrackCacheTransferContext, TrackCacheTransferParams } from './trackCacheTransfer'

type CacheIoOperations = {
  'reorder-set-items': {
    params: { playlistUuid: string; orderedIds: string[]; expectedIds?: string[] }
    result: boolean
  }
  'remove-set-items': { params: string[]; result: string[] }
  'find-orphaned-set-files': { params: string[]; result: string[] }
  'has-set-reference': { params: string; result: boolean }
  'render-waveform': {
    params: PersistedWaveformRequest
    result: ReturnType<typeof buildPersistedWaveformView>
  }
  'transfer-core': { params: TrackCacheTransferParams; result: TrackCacheTransferContext | null }
  'transfer-track': { params: TrackCacheTransferParams; result: void }
  'update-song-cache': { params: Parameters<typeof updateSongCacheEntry>; result: boolean }
  'export-waveforms': {
    params: ExportTrackWaveformsParams
    result: SetPackageAssetEntry | undefined
  }
}

type Operation = keyof CacheIoOperations
type RequestData = {
  [Key in Operation]: { operation: Key; params: CacheIoOperations[Key]['params'] }
}[Operation]
export type CacheIoWorkerRequest = { id: number; databaseDir: string } & RequestData
export type CacheIoWorkerResponse = { id: number } & (
  | { result: CacheIoOperations[Operation]['result'] }
  | { error: string; code?: SetPackageError['code']; fileNames?: string[] }
)

const configuredRoot = () => store.databaseDir || store.settingConfig.databaseUrl

export function getLibraryCacheIoWorkerRoot(): string | undefined {
  // 独立脚本和 worker 本身直接调用实现。事务内继续使用当前连接，避免等待自己持有的锁。
  if (!isMainThread || process.type !== 'browser') return undefined
  const db = getLibraryDb()
  return db && !db.inTransaction && !db.memory ? configuredRoot() : undefined
}

let worker: Worker | undefined
let idleTimer: NodeJS.Timeout | undefined
let nextId = 0
let queued: Promise<void> = Promise.resolve()
let pending:
  | {
      id: number
      resolve: (result: CacheIoOperations[Operation]['result']) => void
      reject: (error: Error) => void
    }
  | undefined

function retireWorker(current: Worker, error: Error) {
  if (worker !== current) return
  clearTimeout(idleTimer)
  worker = undefined
  pending?.reject(error)
  pending = undefined
  void current.terminate()
}

function ensureWorker(): Worker {
  if (worker) return worker
  const current = new Worker(resolveMainWorkerPath(__dirname, 'libraryCacheIoWorker.js'))
  worker = current
  current.on('error', (error) =>
    retireWorker(current, error instanceof Error ? error : new Error(String(error)))
  )
  current.on('exit', (code) =>
    retireWorker(current, new Error(`Library cache worker exited (${code})`))
  )
  current.on('message', (response: CacheIoWorkerResponse) => {
    if (receiveCacheError(response)) return
    if (worker !== current || pending?.id !== response.id) return
    const task = pending
    pending = undefined
    current.unref()
    idleTimer = setTimeout(() => {
      retireWorker(current, new Error('Library cache worker idle'))
    }, 30_000)
    idleTimer.unref()
    if ('error' in response) {
      task.reject(
        response.code
          ? new SetPackageError(response.code, response.error, response.fileNames)
          : new Error(response.error)
      )
    } else {
      task.resolve(response.result)
    }
  })
  return current
}

export function runLibraryCacheIoTask<Key extends Operation>(
  databaseDir: string,
  operation: Key,
  params: CacheIoOperations[Key]['params']
): Promise<CacheIoOperations[Key]['result']> {
  // 单飞，避免慢盘上导出波形与迁移缓存互相争抢同一个 SQLite 文件。
  const run = queued.then(() => {
    if (configuredRoot() !== databaseDir)
      throw new Error('Library changed before cache work started')
    const current = ensureWorker()
    clearTimeout(idleTimer)
    current.ref()
    return new Promise<CacheIoOperations[Key]['result']>((resolve, reject) => {
      const id = ++nextId
      pending = {
        id,
        resolve: (result) => resolve(result as CacheIoOperations[Key]['result']),
        reject
      }
      try {
        current.postMessage({ id, databaseDir, operation, params })
      } catch (error) {
        retireWorker(current, error instanceof Error ? error : new Error(String(error)))
      }
    })
  })
  queued = run.then(
    () => undefined,
    () => undefined
  )
  return run
}
