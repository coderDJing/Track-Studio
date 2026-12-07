import type { AlbumIdentity } from '../../../shared/albumIdentity'
import type { LibraryTrack } from './libraryTracks'
import { readAlbumIdentityFromFile } from './albumIdentityRead'
import { analyzeIncompleteAlbums, type IncompleteAlbumDraft } from './albumCompleteness'
import {
  decideOnlineMatch,
  type AlbumMatchInput,
  type IncompleteAlbumDecision
} from './albumReleaseMatch'
import { writeAlbumIdentity, type CollectionHealthAlbumIdentity } from './store'

const READ_CONCURRENCY = 3
const MAX_ONLINE_LOOKUPS = 24

export function assignAlbumIdentity(track: LibraryTrack, identity: AlbumIdentity): void {
  track.albumArtist = identity.albumArtist
  track.trackNo = identity.trackNo
  track.trackTotal = identity.trackTotal
  track.discNo = identity.discNo
  track.albumIdentityPending = false
}

const toMatchInput = (draft: IncompleteAlbumDraft): AlbumMatchInput => ({
  album: draft.group.album,
  albumArtist: draft.lookupArtist,
  discNo: draft.group.discNo,
  trackTotal: draft.group.trackTotal,
  withheld: draft.withheld,
  owned: draft.ownedForMatch,
  missingTrackNos: draft.group.missing.map((item) => item.trackNo)
})

const needsLookup = (draft: IncompleteAlbumDraft): boolean => {
  if (!draft.lookupArtist.trim()) return false
  const titled = draft.ownedForMatch.some((track) => track.trackNo && track.title.trim())
  if (!titled) return false
  if (draft.withheld) return true
  return draft.group.missing.length > 0
}

async function readPendingIdentities(
  tracks: LibraryTrack[],
  shouldStop: () => boolean,
  onProgress: () => void
): Promise<void> {
  const pending = tracks.filter((track) => track.albumIdentityPending)
  let cursor = 0
  let sinceEmit = 0
  const workers = Array.from({ length: Math.min(READ_CONCURRENCY, pending.length) }, async () => {
    while (!shouldStop()) {
      const index = cursor
      cursor += 1
      const track = pending[index]
      if (!track) return
      const identity = await readAlbumIdentityFromFile(track.absFilePath)
      if (shouldStop()) return
      assignAlbumIdentity(track, identity)
      const row: CollectionHealthAlbumIdentity = {
        listRoot: track.listRoot,
        filePath: track.filePath,
        size: track.size,
        mtimeMs: track.mtimeMs,
        ...identity
      }
      try {
        writeAlbumIdentity(row)
      } catch {
        // 缓存写失败不影响这次体检，下次再读文件。
      }
      sinceEmit += 1
      if (sinceEmit >= 8) {
        sinceEmit = 0
        onProgress()
      }
    }
  })
  await Promise.all(workers)
  if (!shouldStop()) onProgress()
}

/**
 * 先把缺的曲号读齐，再按专辑逐张检索。在线检索失败不会挡住其他检查。
 * 这里不写音频标签。
 */
export async function enrichAlbumCompleteness(options: {
  tracks: LibraryTrack[]
  ignoredKeys: ReadonlySet<string>
  signal: AbortSignal
  shouldStop: () => boolean
  onIdentity: () => void
  onDecision: (groupKey: string, decision: IncompleteAlbumDecision) => void
}): Promise<void> {
  const stop = () => options.shouldStop() || options.signal.aborted
  if (options.tracks.some((track) => track.albumIdentityPending)) {
    await readPendingIdentities(options.tracks, stop, options.onIdentity)
  }
  if (stop()) return
  const drafts = analyzeIncompleteAlbums(options.tracks, options.ignoredKeys)
  const lookups = drafts
    .filter(needsLookup)
    .sort((left, right) => Number(left.withheld) - Number(right.withheld))
    .slice(0, MAX_ONLINE_LOOKUPS)
  const lookupKeys = new Set(lookups.map((draft) => draft.group.groupKey))
  for (const draft of drafts) {
    if (stop()) return
    if (lookupKeys.has(draft.group.groupKey) || !draft.withheld) continue
    options.onDecision(draft.group.groupKey, { kind: 'drop' })
  }
  if (lookups.length === 0) return
  const { lookupAlbumReleases } = await import('./albumReleaseLookup')
  for (const draft of lookups) {
    if (stop()) return
    let decision: IncompleteAlbumDecision = draft.withheld ? { kind: 'drop' } : { kind: 'local' }
    try {
      const results = await lookupAlbumReleases(
        draft.group.album,
        draft.lookupArtist,
        options.signal
      )
      if (stop()) return
      decision = decideOnlineMatch(toMatchInput(draft), results)
    } catch {
      decision = draft.withheld ? { kind: 'drop' } : { kind: 'local' }
    }
    options.onDecision(draft.group.groupKey, decision)
  }
}
