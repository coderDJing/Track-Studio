import { parentPort } from 'node:worker_threads'
import { forwardCacheErrors } from '../caughtError'
import { withLibraryCacheWorkerConnection } from '../libraryDb'
import store from '../store'
import {
  findSetItemsByFilePath,
  removeSetItemsReturningPaths,
  reorderSetPlaylistItems
} from '../setListDb'
import { readManagedAudioReferences } from '../services/managedAudioReferences'
import { updateSongCacheEntry } from '../services/songCacheMaintenance'
import type { CacheIoWorkerRequest, CacheIoWorkerResponse } from '../services/libraryCacheIoWorker'
import { SetPackageError } from '../services/setPackage/manifest'
import { exportTrackWaveforms } from '../services/setPackage/waveformTransfer'
import { transferTrackCaches, transferTrackCoreCache } from '../services/trackCacheTransfer'
import { buildPersistedWaveformView } from '../services/persistedWaveform'
import { collectTransferableArrayBuffers } from './transferableBuffers'

async function runTask(request: CacheIoWorkerRequest) {
  switch (request.operation) {
    case 'reorder-set-items': {
      const { playlistUuid, orderedIds, expectedIds } = request.params
      return reorderSetPlaylistItems(playlistUuid, orderedIds, expectedIds)
    }
    case 'remove-set-items':
      return removeSetItemsReturningPaths(request.params)
    case 'has-set-reference':
      return findSetItemsByFilePath(request.params, { requireComplete: true }).length > 0
    case 'find-orphaned-set-files': {
      const protects = readManagedAudioReferences()
      const orphaned: string[] = []
      for (const file of request.params) {
        if (!(await protects(file))) orphaned.push(file)
      }
      return orphaned
    }
    case 'transfer-core':
      return transferTrackCoreCache(request.params)
    case 'transfer-track':
      return transferTrackCaches(request.params)
    case 'update-song-cache':
      return updateSongCacheEntry(...request.params)
    case 'export-waveforms':
      return exportTrackWaveforms(request.params)
  }
}

if (parentPort) forwardCacheErrors((message) => parentPort?.postMessage(message))
parentPort?.on('message', async (request: CacheIoWorkerRequest) => {
  const { id, databaseDir } = request
  let response: CacheIoWorkerResponse
  try {
    if (request.operation === 'render-waveform') {
      const result = buildPersistedWaveformView(request.params)
      parentPort?.postMessage({ id, result }, collectTransferableArrayBuffers(result))
      return
    }
    const result = await withLibraryCacheWorkerConnection(databaseDir, async () => {
      store.databaseDir = databaseDir
      try {
        return await runTask(request)
      } finally {
        store.databaseDir = ''
      }
    })
    response = { id, result }
  } catch (error) {
    response = {
      id,
      error: error instanceof Error ? error.message : String(error),
      ...(error instanceof SetPackageError ? { code: error.code, fileNames: error.fileNames } : {})
    }
  }
  parentPort?.postMessage(response)
})
