import type {
  CollectionHealthActionFailure,
  CollectionHealthActionResponse,
  CollectionHealthMetadataUpdate,
  CollectionHealthUnifyAlbumRequest
} from '../../../shared/collectionHealth'
import { readTrackMetadataForEdit, updateTrackMetadata } from '../metadataEditor'
import { mainFilePathKey } from '../../filePathComparison'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import {
  getCollectionHealthSnapshot,
  notifyCollectionHealthTracksChanged,
  resolveCollectionHealthTrack
} from './scan'
import { patchReviewedTagCache } from './reviewedTagCache'
import { getCollectionHealthLibraryRoot } from './libraryTracks'
import { resolveReviewedTagPath } from './reviewedTagPath'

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
  const root = getCollectionHealthLibraryRoot(snapshot.libraryName)
  if (!root || !targetAlbum || !group?.variants.some((variant) => variant.album === params.album))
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
    const key = mainFilePathKey(ref.filePath)
    if (seen.has(key)) continue
    seen.add(key)
    targets.push({
      track,
      ref,
      eligible:
        track &&
        mainFilePathKey(track.absFilePath) === key &&
        expectedByPath.get(key) === ref.expectedAlbum &&
        ref.expectedAlbum !== targetAlbum
    })
  }
  if (!targets.length) return null

  const failed: CollectionHealthActionFailure[] = []
  const libraryUpdateFailed: string[] = []
  const updates: CollectionHealthMetadataUpdate[] = []
  const total = targets.length
  let done = 0
  batchActive = true
  try {
    onProgress?.(0, total)
    for (const { track, ref, eligible } of targets) {
      const filePath = track?.absFilePath ?? ref.filePath
      const expectedAlbum = ref.expectedAlbum
      try {
        if (!track || !eligible) throw new Error('REVIEW_CHANGED')
        const canWrite = () =>
          !isLibraryMergeMutationLocked() &&
          resolveCollectionHealthTrack(params.requestId, ref) === track &&
          !!getCollectionHealthSnapshot()?.checks.albumTags.albumGroups.includes(group)
        const canonical = resolveReviewedTagPath(root, filePath)
        const assertCurrent = () => {
          if (
            !canWrite() ||
            mainFilePathKey(resolveReviewedTagPath(root, filePath)) !== mainFilePathKey(canonical)
          ) {
            throw new Error('REVIEW_CHANGED')
          }
        }
        assertCurrent()
        const detail = await readTrackMetadataForEdit(filePath)
        const source = detail?.editRevision
        assertCurrent()
        if (!source) throw new Error('READ_FAILED')
        const cachePatch = {
          field: 'album' as const,
          expected: expectedAlbum,
          source,
          isCurrent: canWrite
        }
        if ((detail.album ?? '') !== expectedAlbum) {
          track.album = detail.album ?? ''
          if (await patchReviewedTagCache(track, { ...cachePatch, value: detail.album })) {
            updates.push({ song: { filePath, album: detail.album } })
          }
          throw new Error('REVIEW_CHANGED')
        }
        const result = await updateTrackMetadata(
          { filePath, album: targetAlbum, editRevision: source },
          {
            assertCurrent,
            verifyStaged: (staged) => {
              if (staged.album !== targetAlbum) throw new Error('ALBUM_VERIFY_FAILED')
              if (
                staged.coverCount !== detail.coverCount ||
                staged.cover?.dataUrl !== detail.cover?.dataUrl
              ) {
                throw new Error('COVER_VERIFY_FAILED')
              }
            },
            syncLibrary: (written) =>
              patchReviewedTagCache(track, { ...cachePatch, value: targetAlbum, written })
          }
        )
        track.album = targetAlbum
        updates.push({ song: { filePath, album: targetAlbum } })
        if (result.libraryUpdateFailed) libraryUpdateFailed.push(filePath)
      } catch (error) {
        failed.push({ filePath, error: summarizeError(error) })
      } finally {
        onProgress?.(++done, total)
      }
    }
    return {
      snapshot: notifyCollectionHealthTracksChanged(params.requestId) ?? snapshot,
      failed,
      libraryUpdateFailed,
      updates
    }
  } finally {
    batchActive = false
  }
}
