import type {
  CollectionHealthActionFailure,
  CollectionHealthActionResponse,
  CollectionHealthMetadataUpdate,
  CollectionHealthUnifyAlbumRequest
} from '../../../shared/collectionHealth'
import { readTrackMetadataForEdit, updateTrackMetadata } from '../metadataEditor'
import { mainFilePathKey } from '../../filePathComparison'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../../libraryCacheDb'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import {
  getCollectionHealthSnapshot,
  notifyCollectionHealthTracksChanged,
  resolveCollectionHealthTrack
} from './scan'

type ErrorLike = { message?: unknown; code?: unknown; stderr?: unknown }

const summarizeError = (err: unknown): string => {
  if (err && typeof err === 'object') {
    const error = err as ErrorLike
    if (typeof error.stderr === 'string' && error.stderr.trim()) return error.stderr.trim()
    if (typeof error.message === 'string' && error.message.trim()) return error.message.trim()
    if (typeof error.code === 'string' && error.code.trim()) return error.code.trim()
  }
  const text = String(err ?? '').trim()
  return text || 'UNKNOWN'
}

let batchActive = false

export async function unifyAlbumTags(
  params: CollectionHealthUnifyAlbumRequest,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> {
  const snapshot = getCollectionHealthSnapshot()
  if (
    batchActive ||
    snapshot?.requestId !== params.requestId ||
    snapshot.libraryName !== 'CuratedLibrary'
  )
    return null
  const targetAlbum = params.album.trim()
  const group = snapshot.checks.albumTags.albumGroups.find(
    (item) => item.groupKey === params.groupKey
  )
  if (!targetAlbum || !group?.variants.some((variant) => variant.album === params.album))
    return null
  const expectedByPath = new Map(
    group.variants.flatMap((variant) =>
      variant.tracks.map((hit) => [mainFilePathKey(hit.filePath), variant.album] as const)
    )
  )
  const seen = new Set<string>()
  const targets = []
  for (const ref of params.tracks) {
    const track = resolveCollectionHealthTrack(params.requestId, ref)
    if (!track) return null
    const key = mainFilePathKey(track.absFilePath)
    if (expectedByPath.get(key) !== ref.expectedAlbum || ref.expectedAlbum === params.album)
      return null
    if (seen.has(key)) continue
    seen.add(key)
    targets.push({ track, expectedAlbum: ref.expectedAlbum })
  }
  if (!targets.length) return null

  const failed: CollectionHealthActionFailure[] = []
  const updates: CollectionHealthMetadataUpdate[] = []
  const total = targets.length
  let done = 0
  const canWrite = () =>
    !isLibraryMergeMutationLocked() && getCollectionHealthSnapshot()?.requestId === params.requestId
  batchActive = true
  try {
    onProgress?.(0, total)
    for (const { track, expectedAlbum } of targets) {
      try {
        const detail = await readTrackMetadataForEdit(track.absFilePath)
        if (!canWrite() || !detail?.editRevision) {
          throw new Error('REVIEW_CHANGED')
        }
        if ((detail.album ?? '') !== expectedAlbum) {
          track.album = detail.album ?? ''
          const cached = await loadSongCacheEntry(track.listRoot, track.absFilePath)
          if (cached) {
            await upsertSongCacheEntry(track.listRoot, track.absFilePath, cached, undefined, {
              shouldPersist: canWrite,
              decide: ({ info, size, mtimeMs }) => ({
                info:
                  info &&
                  size === cached.size &&
                  mtimeMs === cached.mtimeMs &&
                  (info.album ?? '') === expectedAlbum
                    ? { ...info, album: detail.album }
                    : null
              })
            })
          }
          throw new Error('REVIEW_CHANGED')
        }
        const result = await updateTrackMetadata({
          filePath: track.absFilePath,
          album: targetAlbum,
          patchRevision: detail.editRevision
        })
        track.album = result.detail.album ?? targetAlbum
        updates.push({ song: result.songInfo, oldFilePath: result.renamedFrom })
      } catch (error) {
        failed.push({ filePath: track.absFilePath, error: summarizeError(error) })
      } finally {
        onProgress?.(++done, total)
      }
    }
    return {
      snapshot: notifyCollectionHealthTracksChanged(params.requestId) ?? snapshot,
      failed,
      updates
    }
  } finally {
    batchActive = false
  }
}
