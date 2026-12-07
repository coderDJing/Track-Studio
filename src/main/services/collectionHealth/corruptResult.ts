import type {
  CollectionHealthCheckResult,
  CollectionHealthCheckStatus,
  CollectionHealthCorruptReason,
  CollectionHealthTrackHit
} from '../../../shared/collectionHealth'
import type { LibraryTrack } from './libraryTracks'
import { toTrackHit, trackRuntimeKey } from './fastChecks'
import { ignoreKey } from './store'

export type IntegrityState = {
  ok: boolean
  reason?: CollectionHealthCorruptReason
}

const toCorruptHit = (
  track: LibraryTrack,
  reason: CollectionHealthCorruptReason
): CollectionHealthTrackHit => ({
  ...toTrackHit(track),
  corruptReason: reason
})

export function buildCorruptCheckResult(params: {
  tracks: LibraryTrack[]
  integrityByRuntimeKey: ReadonlyMap<string, IntegrityState>
  ignoredKeys: ReadonlySet<string>
  status: CollectionHealthCheckStatus
}): CollectionHealthCheckResult {
  const hits: CollectionHealthTrackHit[] = []
  const ignoredTracks: CollectionHealthTrackHit[] = []
  const total = params.tracks.length
  let done = 0
  for (const track of params.tracks) {
    const state = params.integrityByRuntimeKey.get(trackRuntimeKey(track))
    if (!state) continue
    done += 1
    if (state.ok || !state.reason) continue
    if (params.ignoredKeys.has(ignoreKey(track.listRoot, track.filePath, 'corrupt'))) {
      ignoredTracks.push(toCorruptHit(track, state.reason))
    } else {
      hits.push(toCorruptHit(track, state.reason))
    }
  }
  hits.sort((left, right) => left.fileName.localeCompare(right.fileName))
  return {
    status: done === total ? 'ready' : params.status,
    hitCount: hits.length,
    ignoredCount: ignoredTracks.length,
    trackHits: hits,
    ignoredTracks,
    albumGroups: [],
    duplicateGroups: [],
    done,
    total
  }
}
