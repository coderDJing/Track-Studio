import type {
  CollectionHealthActionResponse,
  CollectionHealthUnifyGenreRequest
} from '../../../shared/collectionHealth'
import { lstat } from 'node:fs/promises'
import { readTrackSongInfo } from '../metadataEditor'
import { mainFilePathKey } from '../../filePathComparison'
import { log } from '../../log'
import { fileRevision, sameFileRevision } from '../trackFileRevision'
import { withTrackMetadataWriteLock } from '../trackMetadataWriteLock'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import { getCollectionHealthLibraryRoot } from './libraryTracks'
import {
  getCollectionHealthSnapshot,
  notifyCollectionHealthTracksChanged,
  resolveCollectionHealthTrack
} from './scan'
import { writeReviewedGenre } from './writeReviewedGenre'
import { patchReviewedTagCache, tagValue } from './reviewedTagCache'

let batchActive = false

export async function unifyGenreTags(
  payload: CollectionHealthUnifyGenreRequest,
  progress: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> {
  const snapshot = getCollectionHealthSnapshot()
  if (batchActive || snapshot?.requestId !== payload.requestId) return null
  const { libraryName } = snapshot
  if (libraryName !== 'CuratedLibrary' && libraryName !== 'FilterLibrary') return null
  const root = getCollectionHealthLibraryRoot(libraryName)
  const group = snapshot.checks.genreTags.genreGroups?.find((g) => g.groupKey === payload.groupKey)
  if (!root || !group?.variants.some((v) => v.genre === payload.genre)) return null
  const variants = new Map(
    group.variants.flatMap((v) =>
      v.tracks.map((t) => [mainFilePathKey(t.filePath), v.genre] as const)
    )
  )
  const seen = new Set<string>()
  const targets = []
  for (const ref of payload.tracks) {
    const key = mainFilePathKey(ref.filePath)
    if (seen.has(key)) continue
    seen.add(key)
    const track = resolveCollectionHealthTrack(payload.requestId, ref)
    targets.push({
      track,
      ref,
      eligible:
        track &&
        mainFilePathKey(track.absFilePath) === key &&
        variants.get(key) === ref.expectedGenre &&
        ref.expectedGenre !== payload.genre
    })
  }
  const updates: NonNullable<CollectionHealthActionResponse['updates']> = []
  const failed: CollectionHealthActionResponse['failed'] = []
  const libraryUpdateFailed: string[] = []
  batchActive = true
  try {
    let done = 0
    progress(done, targets.length)
    for (const { track, ref, eligible } of targets) {
      const filePath = track?.absFilePath ?? ref.filePath
      const expected = ref.expectedGenre
      try {
        if (!track || !eligible) throw new Error('REVIEW_CHANGED')
        const canWrite = () =>
          !isLibraryMergeMutationLocked() &&
          resolveCollectionHealthTrack(payload.requestId, ref) === track &&
          !!getCollectionHealthSnapshot()?.checks.genreTags.genreGroups?.includes(group)
        await withTrackMetadataWriteLock(filePath, async () => {
          if (!canWrite()) throw new Error('REVIEW_CHANGED')
          const stat = await lstat(filePath)
          if (!stat.isFile()) throw new Error('REVIEW_CHANGED')
          const source = fileRevision(stat)
          const diskSong = await readTrackSongInfo(filePath)
          if (!canWrite() || !sameFileRevision(await lstat(filePath), source)) {
            throw new Error('REVIEW_CHANGED')
          }
          if (!diskSong) throw new Error('READ_FAILED')
          const cachePatch = { field: 'genre' as const, expected, source, isCurrent: canWrite }
          if (tagValue(diskSong.genre, 'genre') !== expected) {
            track.genre = diskSong.genre
            if (await patchReviewedTagCache(track, { ...cachePatch, value: diskSong.genre })) {
              updates.push({ song: { filePath, genre: diskSong.genre } })
            }
            throw new Error('REVIEW_CHANGED')
          }
          const genre = payload.genre
          const written = await writeReviewedGenre(
            root,
            filePath,
            expected,
            genre,
            canWrite,
            source
          )
          track.genre = genre
          updates.push({ song: { filePath, genre } })
          let cacheSaved = false
          try {
            cacheSaved = await patchReviewedTagCache(track, {
              ...cachePatch,
              value: genre,
              written
            })
          } catch (error) {
            log.error('[collection-health] genre saved but cache update failed', {
              filePath,
              error
            })
          }
          if (!cacheSaved) libraryUpdateFailed.push(filePath)
        })
      } catch (error) {
        failed.push({
          filePath,
          error: error instanceof Error ? error.message : String(error)
        })
      } finally {
        progress(++done, targets.length)
      }
    }
    return {
      snapshot: notifyCollectionHealthTracksChanged(payload.requestId) ?? snapshot,
      updates,
      libraryUpdateFailed,
      failed
    }
  } finally {
    batchActive = false
  }
}
