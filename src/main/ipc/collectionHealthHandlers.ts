import { readCueAudition } from '../services/collectionHealth/duplicateCueReview'
import type { CueAuditionRequest } from '../../shared/duplicateCueMerge'
import { ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import mainWindow from '../window/mainWindow'
import { isLibraryMergeMutationLocked } from '../services/libraryMerge/runtime'
import {
  controlCollectionHealthQuality,
  markDuplicateGroupNotDuplicate,
  removeCollectionHealthTracks,
  removeDuplicateTracks,
  previewDuplicateGroup,
  setCollectionHealthIgnore,
  setCollectionHealthSnapshotSender,
  startCollectionHealthScan,
  stopCollectionHealthScan
} from '../services/collectionHealth/scan'
import { unifyGenreTags } from '../services/collectionHealth/unifyGenreTags'
import { unifyAlbumTags } from '../services/collectionHealth/actions'
import {
  applyCollectionHealthCovers,
  cancelCollectionHealthCoverOp,
  dropCollectionHealthCovers,
  previewCollectionHealthCovers
} from '../services/collectionHealth/coverLookup'
import type {
  CollectionHealthCheck,
  CollectionHealthSnapshot,
  CollectionHealthQualityRequest,
  CollectionHealthIgnoreToggleRequest,
  CollectionHealthMarkDuplicateFalseRequest,
  CollectionHealthRemoveDuplicatesRequest,
  CollectionHealthRemoveTracksRequest,
  CollectionHealthStartRequest,
  CollectionHealthUnifyAlbumRequest,
  CollectionHealthUnifyGenreRequest,
  CollectionHealthApplyCoversRequest,
  CollectionHealthCoverPreviewRequest,
  CollectionHealthDropCoversRequest,
  CollectionHealthTrackRef
} from '../../shared/collectionHealth'
import type { CoreLibraryName } from '../coreLibraries'
import { compactQualitySnapshot } from '../../shared/collectionHealth'

const SUPPORTED_LIBRARIES = new Set<string>(['FilterLibrary', 'CuratedLibrary', 'SetLibrary'])

const isSupportedLibrary = (value: unknown): value is CoreLibraryName =>
  typeof value === 'string' && SUPPORTED_LIBRARIES.has(value)

const isValidRef = (value: unknown): value is CollectionHealthTrackRef => {
  if (!value || typeof value !== 'object') return false
  const ref = value as Record<string, unknown>
  return typeof ref.listRoot === 'string' && typeof ref.filePath === 'string'
}

const isValidCheck = (value: unknown): value is CollectionHealthCheck =>
  value === 'lowBitrate' ||
  value === 'quality' ||
  value === 'corrupt' ||
  value === 'noCover' ||
  value === 'albumTags' ||
  value === 'incompleteAlbums' ||
  value === 'genreTags' ||
  value === 'duplicates'

const sendSnapshot = (
  snapshot: CollectionHealthSnapshot,
  previous: CollectionHealthSnapshot | null
) => {
  const targetWindow = mainWindow.instance
  if (!targetWindow || targetWindow.isDestroyed()) return
  targetWindow.webContents.send(
    'collection-health:snapshot-updated',
    compactQualitySnapshot(previous, snapshot)
  )
}

const emitProgress = (
  progressId: string,
  titleKey: string,
  now: number,
  total: number,
  isInitial = false,
  dismiss = false
) => {
  const target = mainWindow.instance
  if (!target || target.isDestroyed()) return
  try {
    target.webContents.send('progressSet', {
      id: progressId,
      titleKey,
      now,
      total,
      isInitial,
      dismiss
    })
  } catch {}
}

const withProgress = async <T>(
  titleKey: string,
  operation: (progress: (done: number, total: number) => void) => Promise<T>
): Promise<T> => {
  const progressId = `collection_health_${randomUUID()}`
  let lastEmitAt = 0
  let emitted = false
  let completed = false
  try {
    return await operation((done, total) => {
      const now = Date.now()
      if (emitted && done < total && now - lastEmitAt < 200) return
      emitted = true
      completed = total > 0 && done >= total
      lastEmitAt = now
      emitProgress(progressId, titleKey, done, total, done === 0)
    })
  } finally {
    if (emitted && !completed) emitProgress(progressId, titleKey, 0, 0, false, true)
  }
}

export function registerCollectionHealthHandlers() {
  setCollectionHealthSnapshotSender(sendSnapshot)

  ipcMain.handle('collection-health:start', async (_e, payload?: CollectionHealthStartRequest) => {
    if (!payload || !isSupportedLibrary(payload.libraryName)) return null
    if (isLibraryMergeMutationLocked()) return null
    return await startCollectionHealthScan({
      libraryName: payload.libraryName,
      clientToken: typeof payload.clientToken === 'string' ? payload.clientToken : undefined,
      lowBitrateThresholdKbps:
        typeof payload.lowBitrateThresholdKbps === 'number'
          ? payload.lowBitrateThresholdKbps
          : undefined,
      forceCorruptRecheck: payload.forceCorruptRecheck === true
    })
  })

  ipcMain.handle(
    'collection-health:stop',
    (_e, payload?: { requestId?: number; clientToken?: string }) => {
      const requestId = typeof payload?.requestId === 'number' ? payload.requestId : undefined
      const clientToken = typeof payload?.clientToken === 'string' ? payload.clientToken : undefined
      if (requestId === undefined && !clientToken) return false
      const stopped = stopCollectionHealthScan(requestId, clientToken)
      if (stopped) cancelCollectionHealthCoverOp()
      return stopped
    }
  )

  ipcMain.handle('collection-health:quality', (_e, payload?: CollectionHealthQualityRequest) => {
    if (!payload || !Number.isSafeInteger(payload.requestId)) return null
    if (!['start', 'cancel', 'recheck', 'snapshot'].includes(payload.action)) return null
    if (
      (payload.action === 'start' || payload.action === 'recheck') &&
      isLibraryMergeMutationLocked()
    )
      return null
    const tracks = payload.tracks
    if (
      tracks !== undefined &&
      (!Array.isArray(tracks) || !tracks.length || !tracks.every(isValidRef))
    ) {
      return null
    }
    return controlCollectionHealthQuality(payload)
  })

  ipcMain.handle(
    'collection-health:set-ignore',
    (_e, payload?: CollectionHealthIgnoreToggleRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (!isValidRef(payload) || !isValidCheck(payload.check)) return null
      return setCollectionHealthIgnore({
        requestId: payload.requestId,
        listRoot: payload.listRoot,
        filePath: payload.filePath,
        check: payload.check,
        ignored: payload.ignored !== false
      })
    }
  )

  ipcMain.handle(
    'collection-health:mark-not-duplicate',
    (_e, payload?: CollectionHealthMarkDuplicateFalseRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (typeof payload.groupId !== 'string' || !payload.groupId) return null
      return markDuplicateGroupNotDuplicate({
        requestId: payload.requestId,
        groupId: payload.groupId
      })
    }
  )

  ipcMain.handle('collection-health:cue-audition', (_event, payload: CueAuditionRequest) =>
    readCueAudition(payload)
  )
  ipcMain.handle(
    'collection-health:preview-duplicate-cues',
    (
      _e,
      payload?: Pick<
        CollectionHealthRemoveDuplicatesRequest,
        'requestId' | 'groupId' | 'keepFilePath'
      >
    ) => {
      if (
        !payload ||
        typeof payload.groupId !== 'string' ||
        typeof payload.keepFilePath !== 'string'
      )
        return null
      return previewDuplicateGroup(payload.requestId, payload.groupId, payload.keepFilePath)
    }
  )
  ipcMain.handle(
    'collection-health:remove-duplicates',
    (_e, payload?: CollectionHealthRemoveDuplicatesRequest) => {
      if (
        !payload ||
        isLibraryMergeMutationLocked() ||
        typeof payload.token !== 'string' ||
        typeof payload.discard !== 'boolean' ||
        !payload.choices ||
        typeof payload.choices !== 'object'
      )
        return null
      return removeDuplicateTracks(payload)
    }
  )

  ipcMain.handle(
    'collection-health:remove-tracks',
    async (_e, payload?: CollectionHealthRemoveTracksRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (isLibraryMergeMutationLocked()) return null
      if (!Array.isArray(payload.tracks)) return null
      const tracks = payload.tracks.filter(isValidRef)
      if (!tracks.length) return null
      return await removeCollectionHealthTracks({
        requestId: payload.requestId,
        tracks
      })
    }
  )

  ipcMain.handle(
    'collection-health:unify-album',
    async (_e, payload?: CollectionHealthUnifyAlbumRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (isLibraryMergeMutationLocked()) return null
      if (
        typeof payload.groupKey !== 'string' ||
        typeof payload.album !== 'string' ||
        !payload.album.trim()
      )
        return null
      if (
        !Array.isArray(payload.tracks) ||
        !payload.tracks.length ||
        !payload.tracks.every(
          (track) => isValidRef(track) && typeof track.expectedAlbum === 'string'
        )
      )
        return null
      return await withProgress('collectionHealth.unifyAlbumProgress', (progress) =>
        unifyAlbumTags(payload, progress)
      )
    }
  )

  ipcMain.handle(
    'collection-health:unify-genre',
    async (_event, payload?: CollectionHealthUnifyGenreRequest) => {
      if (!payload || !Number.isInteger(payload.requestId) || isLibraryMergeMutationLocked())
        return null
      if (
        typeof payload.groupKey !== 'string' ||
        typeof payload.genre !== 'string' ||
        !Array.isArray(payload.tracks)
      )
        return null
      if (
        !payload.tracks.length ||
        !payload.tracks.every(
          (track) => typeof track?.expectedGenre === 'string' && isValidRef(track)
        )
      )
        return null
      return withProgress('collectionHealth.genre.progress', (progress) =>
        unifyGenreTags(payload, progress)
      )
    }
  )

  ipcMain.handle(
    'collection-health:preview-covers',
    async (_e, payload?: CollectionHealthCoverPreviewRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (!Array.isArray(payload.tracks)) return null
      const tracks = payload.tracks.filter(isValidRef)
      if (!tracks.length) return null
      return await withProgress('collectionHealth.coverLookupProgress', (progress) =>
        previewCollectionHealthCovers({ requestId: payload.requestId, tracks }, progress)
      )
    }
  )

  ipcMain.handle(
    'collection-health:apply-covers',
    async (_e, payload?: CollectionHealthApplyCoversRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (isLibraryMergeMutationLocked()) return null
      if (!Array.isArray(payload.covers)) return null
      const covers = payload.covers.filter(isValidRef)
      if (!covers.length) return null
      return await withProgress('collectionHealth.coverApplyProgress', (progress) =>
        applyCollectionHealthCovers({ requestId: payload.requestId, covers }, progress)
      )
    }
  )

  ipcMain.handle(
    'collection-health:drop-covers',
    async (_e, payload?: CollectionHealthDropCoversRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (isLibraryMergeMutationLocked()) return null
      if (!Array.isArray(payload.tracks)) return null
      const tracks = payload.tracks.filter(isValidRef)
      if (!tracks.length) return null
      return await withProgress('collectionHealth.coverUndoProgress', (progress) =>
        dropCollectionHealthCovers({ requestId: payload.requestId, tracks }, progress)
      )
    }
  )
}
