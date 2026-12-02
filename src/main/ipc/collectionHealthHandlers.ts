import { readCueAudition } from '../services/collectionHealth/duplicateCueReview'
import type { CueAuditionRequest } from '../../shared/duplicateCueMerge'
import { ipcMain } from 'electron'
import mainWindow from '../window/mainWindow'
import { isLibraryMergeMutationLocked } from '../services/libraryMerge/runtime'
import {
  getCollectionHealthSnapshot,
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

const SUPPORTED_LIBRARIES = new Set<string>(['FilterLibrary', 'CuratedLibrary', 'SetLibrary'])

const isSupportedLibrary = (value: unknown): value is CoreLibraryName =>
  typeof value === 'string' && SUPPORTED_LIBRARIES.has(value)

const isValidRef = (value: unknown): value is CollectionHealthTrackRef => {
  if (!value || typeof value !== 'object') return false
  const ref = value as Record<string, unknown>
  return typeof ref.listRoot === 'string' && typeof ref.filePath === 'string'
}

const isValidCheck = (value: unknown): value is CollectionHealthCheck =>
  value === 'lowBitrate' || value === 'noCover' || value === 'albumTags' || value === 'duplicates'

const sendSnapshot = () => {
  const targetWindow = mainWindow.instance
  if (!targetWindow || targetWindow.isDestroyed()) return
  const snapshot = getCollectionHealthSnapshot()
  if (!snapshot) return
  try {
    targetWindow.webContents.send('collection-health:snapshot-updated', snapshot)
  } catch {}
}

const emitProgress = (
  progressId: string,
  titleKey: string,
  now: number,
  total: number,
  isInitial = false
) => {
  if (!mainWindow.instance) return
  mainWindow.instance.webContents.send('progressSet', {
    id: progressId,
    titleKey,
    now,
    total,
    isInitial
  })
}

export function registerCollectionHealthHandlers() {
  setCollectionHealthSnapshotSender(() => sendSnapshot())

  ipcMain.handle('collection-health:start', async (_e, payload?: CollectionHealthStartRequest) => {
    if (!payload || !isSupportedLibrary(payload.libraryName)) return null
    if (isLibraryMergeMutationLocked()) return null
    return await startCollectionHealthScan({
      libraryName: payload.libraryName,
      lowBitrateThresholdKbps:
        typeof payload.lowBitrateThresholdKbps === 'number'
          ? payload.lowBitrateThresholdKbps
          : undefined
    })
  })

  ipcMain.handle('collection-health:stop', (_e, payload?: { requestId?: number }) => {
    cancelCollectionHealthCoverOp()
    stopCollectionHealthScan(typeof payload?.requestId === 'number' ? payload.requestId : undefined)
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
      if (typeof payload.album !== 'string' || !payload.album.trim()) return null
      if (!Array.isArray(payload.tracks)) return null
      const tracks = payload.tracks.filter(isValidRef)
      if (!tracks.length) return null
      const progressId = `collection_health_album_${payload.requestId}_${Date.now()}`
      let lastEmitAt = 0
      return await unifyAlbumTags(
        { requestId: payload.requestId, album: payload.album, tracks },
        (done, total) => {
          const now = Date.now()
          if (done < total && now - lastEmitAt < 200) return
          lastEmitAt = now
          emitProgress(progressId, 'collectionHealth.unifyAlbumProgress', done, total, done === 0)
        }
      )
    }
  )

  const emitThrottled = (progressId: string, titleKey: string) => {
    let lastEmitAt = 0
    return (done: number, total: number) => {
      const now = Date.now()
      if (done < total && now - lastEmitAt < 200) return
      lastEmitAt = now
      emitProgress(progressId, titleKey, done, total, done === 0)
    }
  }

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
      return unifyGenreTags(
        payload,
        emitThrottled(
          'collection_health_genre_' + payload.requestId + '_' + Date.now(),
          'collectionHealth.genre.progress'
        )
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
      const progressId = `collection_health_cover_preview_${payload.requestId}_${Date.now()}`
      return await previewCollectionHealthCovers(
        { requestId: payload.requestId, tracks },
        emitThrottled(progressId, 'collectionHealth.coverLookupProgress')
      )
    }
  )

  ipcMain.handle(
    'collection-health:apply-covers',
    async (_e, payload?: CollectionHealthApplyCoversRequest) => {
      if (!payload || typeof payload.requestId !== 'number') return null
      if (isLibraryMergeMutationLocked()) return null
      if (!Array.isArray(payload.covers)) return null
      const covers = payload.covers.filter(
        (item) =>
          isValidRef(item) &&
          typeof item.coverDataUrl === 'string' &&
          item.coverDataUrl.startsWith('data:image/')
      )
      if (!covers.length) return null
      const progressId = `collection_health_cover_apply_${payload.requestId}_${Date.now()}`
      return await applyCollectionHealthCovers(
        { requestId: payload.requestId, covers },
        emitThrottled(progressId, 'collectionHealth.coverApplyProgress')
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
      const progressId = `collection_health_cover_drop_${payload.requestId}_${Date.now()}`
      return await dropCollectionHealthCovers(
        { requestId: payload.requestId, tracks },
        emitThrottled(progressId, 'collectionHealth.coverUndoProgress')
      )
    }
  )
}
