import { lstatSync, type Stats } from 'node:fs'
import type { TrackMetadataRevision } from '../../../shared/trackMetadataEdit'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../../libraryCacheDb'
import { fileRevision, sameFileRevision } from '../trackFileRevision'
import type { LibraryTrack } from './libraryTracks'

export type ReviewedTag = 'album' | 'genre'

export function tagValue(value: string | undefined, field: ReviewedTag): string {
  return field === 'genre' ? (value ?? '').trim() : (value ?? '')
}

type TagCachePatch = {
  field: ReviewedTag
  expected: string
  value: string | undefined
  source: TrackMetadataRevision
  /** A stage's ctime can change when it is renamed into place. */
  written?: Stats
  isCurrent: () => boolean
}

export async function patchReviewedTagCache(track: LibraryTrack, patch: TagCachePatch) {
  const filePath = track.absFilePath
  const { field, expected, value, source, written, isCurrent } = patch
  const live = fileRevision(lstatSync(filePath))
  if (
    !sameFileRevision(live, written ? { ...fileRevision(written), ctimeMs: live.ctimeMs } : source)
  ) {
    return false
  }
  const cached = await loadSongCacheEntry(track.listRoot, filePath)
  if (!cached) return false
  // Keep the cache stale after an external edit so the next playlist refresh reads the other tags.
  const previousStatMatches =
    cached.size === source.size && Math.abs(cached.mtimeMs - source.mtimeMs) <= 1
  const stat = written && previousStatMatches ? written : cached
  const result: { reason?: string } = {}
  const saved = await upsertSongCacheEntry(
    track.listRoot,
    filePath,
    { size: stat.size, mtimeMs: stat.mtimeMs, info: { ...cached.info, [field]: value } },
    undefined,
    {
      shouldPersist: () => {
        if (!isCurrent()) return false
        try {
          return sameFileRevision(lstatSync(filePath), live)
        } catch {
          return false
        }
      },
      decide: ({ info, size, mtimeMs }) => {
        if (info && info[field] === value && size === stat.size && mtimeMs === stat.mtimeMs) {
          return { info: null, reason: 'unchanged' }
        }
        if (
          !info ||
          size !== cached.size ||
          mtimeMs !== cached.mtimeMs ||
          tagValue(info[field], field) !== expected
        ) {
          return { info: null }
        }
        return { info: { ...info, [field]: value } }
      },
      result
    }
  )
  if (written && track.size === source.size && Math.abs(track.mtimeMs - source.mtimeMs) <= 1) {
    track.size = written.size
    track.mtimeMs = written.mtimeMs
  }
  return saved || result.reason === 'unchanged'
}
