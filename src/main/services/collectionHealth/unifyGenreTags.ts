import type {
  CollectionHealthActionResponse,
  CollectionHealthUnifyGenreRequest
} from '../../../shared/collectionHealth'
import { readTrackSongInfo } from '../metadataEditor'
import { mainFilePathKey } from '../../filePathComparison'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../../libraryCacheDb'
import { updateSongCacheEntry } from '../cacheMaintenance'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import { getCollectionHealthLibraryRoot } from './libraryTracks'
import {
  getCollectionHealthSnapshot,
  notifyCollectionHealthTracksChanged,
  resolveCollectionHealthTrack
} from './scan'
import { writeReviewedGenre } from './writeReviewedGenre'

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
    if (variants.get(key) !== ref.expectedGenre || ref.expectedGenre === payload.genre) return null
    const track = resolveCollectionHealthTrack(payload.requestId, ref)
    if (!track || mainFilePathKey(track.absFilePath) !== key) return null
    targets.push({ track, expected: ref.expectedGenre })
  }
  const updates: NonNullable<CollectionHealthActionResponse['updates']> = []
  const failed: CollectionHealthActionResponse['failed'] = []
  batchActive = true
  try {
    let done = 0
    progress(done, targets.length)
    for (const { track, expected } of targets) {
      try {
        const canWrite = () =>
          !isLibraryMergeMutationLocked() &&
          getCollectionHealthSnapshot()?.requestId === payload.requestId
        if (!canWrite()) throw new Error('REVIEW_CHANGED')
        const cached = await loadSongCacheEntry(track.listRoot, track.absFilePath)
        const diskSong = await readTrackSongInfo(track.absFilePath)
        if (!diskSong) throw new Error('REVIEW_CHANGED')
        if (diskSong.genre !== expected) {
          track.genre = diskSong.genre
          // Only refresh the verified genre. Keep the old file stat so a full scan
          // can still detect external changes to the audio or its other tags.
          if (cached) {
            await upsertSongCacheEntry(track.listRoot, track.absFilePath, cached, undefined, {
              shouldPersist: canWrite,
              decide: ({ info, size, mtimeMs }) => ({
                info:
                  info &&
                  size === cached.size &&
                  mtimeMs === cached.mtimeMs &&
                  (info.genre ?? '').trim() === expected
                    ? { ...info, genre: diskSong.genre }
                    : null
              })
            })
          }
          throw new Error('REVIEW_CHANGED')
        }
        await writeReviewedGenre(root, track.absFilePath, expected, payload.genre, canWrite)
        track.genre = payload.genre
        const song = {
          ...cached?.info,
          ...diskSong,
          cover: cached?.info.cover ?? diskSong.cover,
          genre: payload.genre
        }
        await updateSongCacheEntry(track.absFilePath, song)
        updates.push({ song })
      } catch (error) {
        failed.push({
          filePath: track.absFilePath,
          error: error instanceof Error ? error.message : String(error)
        })
      } finally {
        progress(++done, targets.length)
      }
    }
    return {
      snapshot: notifyCollectionHealthTracksChanged(payload.requestId) ?? snapshot,
      updates,
      failed
    }
  } finally {
    batchActive = false
  }
}
