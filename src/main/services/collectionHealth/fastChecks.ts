import type {
  CollectionHealthAlbumGroup,
  CollectionHealthGenreVariant,
  CollectionHealthAlbumVariant,
  CollectionHealthCheckResult,
  CollectionHealthTrackHit
} from '../../../shared/collectionHealth'
import type { LibraryTrack } from './libraryTracks'
import { mainFilePathKey } from '../../filePathComparison'
import { ignoreKey } from './store'

export const DEFAULT_LOW_BITRATE_KBPS = 192

/** UI 动作回传的曲目引用按“歌单根 + 绝对路径”定位，避免渲染层接触缓存键。 */
export const trackRefKey = (listRoot: string, absFilePath: string): string =>
  `${mainFilePathKey(listRoot)}\u0000${mainFilePathKey(absFilePath)}`

export const trackRuntimeKey = (track: LibraryTrack): string =>
  trackRefKey(track.listRoot, track.absFilePath)

export const toTrackHit = (track: LibraryTrack): CollectionHealthTrackHit => ({
  kind: 'track',
  listRoot: track.listRoot,
  filePath: track.absFilePath,
  fileName: track.fileName,
  title: track.title || undefined,
  artist: track.artist || undefined,
  album: track.album.trim() || undefined,
  duration: track.duration || undefined,
  bitrate: track.bitrate ?? undefined,
  songListName: track.songListName,
  songListPath: track.songListPath,
  songListUuid: track.songListUuid
})

const emptyResult = (): CollectionHealthCheckResult => ({
  status: 'ready',
  hitCount: 0,
  ignoredCount: 0,
  trackHits: [],
  ignoredTracks: [],
  albumGroups: [],
  duplicateGroups: [],
  done: 0,
  total: 0
})

export function buildLowBitrateResult(
  tracks: LibraryTrack[],
  thresholdKbps: number,
  ignoredKeys: ReadonlySet<string>
): CollectionHealthCheckResult {
  const hits: LibraryTrack[] = []
  const ignoredTracks: CollectionHealthTrackHit[] = []
  for (const track of tracks) {
    if (track.bitrate === null || track.bitrate >= thresholdKbps) continue
    if (ignoredKeys.has(ignoreKey(track.listRoot, track.filePath, 'lowBitrate'))) {
      ignoredTracks.push(toTrackHit(track))
      continue
    }
    hits.push(track)
  }
  hits.sort(
    (left, right) =>
      (left.bitrate ?? 0) - (right.bitrate ?? 0) || left.fileName.localeCompare(right.fileName)
  )
  return {
    ...emptyResult(),
    hitCount: hits.length,
    ignoredCount: ignoredTracks.length,
    trackHits: hits.map(toTrackHit),
    ignoredTracks,
    done: tracks.length,
    total: tracks.length
  }
}

const normalizeAlbumKey = (album: string): string =>
  album.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

type AlbumBucket = {
  groupKey: string
  tracks: LibraryTrack[]
  ignored: LibraryTrack[]
}

/** 按归一化后的专辑名分组，只报告原始写法不同的组。 */
export function buildAlbumTagsResult(
  tracks: LibraryTrack[],
  ignoredKeys: ReadonlySet<string>
): CollectionHealthCheckResult {
  const buckets = new Map<string, AlbumBucket>()
  for (const track of tracks) {
    const groupKey = normalizeAlbumKey(track.album)
    if (!groupKey) continue
    let bucket = buckets.get(groupKey)
    if (!bucket) {
      bucket = { groupKey, tracks: [], ignored: [] }
      buckets.set(groupKey, bucket)
    }
    if (ignoredKeys.has(ignoreKey(track.listRoot, track.filePath, 'albumTags'))) {
      bucket.ignored.push(track)
    } else {
      bucket.tracks.push(track)
    }
  }

  const groups: CollectionHealthAlbumGroup[] = []
  const ignoredTracks: CollectionHealthTrackHit[] = []
  for (const bucket of buckets.values()) {
    for (const track of bucket.ignored) ignoredTracks.push(toTrackHit(track))
    if (bucket.tracks.length < 2) continue

    const variantMap = new Map<string, LibraryTrack[]>()
    for (const track of bucket.tracks) {
      let variantTracks = variantMap.get(track.album)
      if (!variantTracks) {
        variantTracks = []
        variantMap.set(track.album, variantTracks)
      }
      variantTracks.push(track)
    }
    if (variantMap.size < 2) continue

    const variants: CollectionHealthAlbumVariant[] = [...variantMap.entries()]
      .map(([album, variantTracks]) => ({
        album,
        count: variantTracks.length,
        artists: [...new Set(variantTracks.map((track) => track.artist.trim()).filter(Boolean))],
        tracks: variantTracks.map(toTrackHit)
      }))
      .sort((left, right) => right.count - left.count || left.album.localeCompare(right.album))

    groups.push({
      kind: 'albumGroup',
      groupKey: bucket.groupKey,
      displayName: variants[0]?.album.trim() || bucket.groupKey,
      trackCount: bucket.tracks.length,
      variants
    })
  }

  groups.sort(
    (left, right) =>
      right.trackCount - left.trackCount || left.displayName.localeCompare(right.displayName)
  )
  ignoredTracks.sort((left, right) => (left.title || '').localeCompare(right.title || ''))
  return {
    ...emptyResult(),
    hitCount: groups.length,
    ignoredCount: ignoredTracks.length,
    albumGroups: groups,
    ignoredTracks,
    done: tracks.length,
    total: tracks.length
  }
}

/** Preserve separators used in compound genres (R&B, Pop/Rock, Jazz+Funk). */
export const genreSpellingKey = (genre: string) =>
  genre
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{Pd}_.’']+/gu, '')

export function buildGenreTagsResult(tracks: LibraryTrack[]): CollectionHealthCheckResult {
  const buckets = new Map<string, Map<string, CollectionHealthGenreVariant>>()
  for (const track of tracks) {
    const genre = track.genre?.trim()
    if (!genre) continue
    const key = genreSpellingKey(genre)
    if (!key) continue
    const variants = buckets.get(key) ?? new Map<string, CollectionHealthGenreVariant>()
    buckets.set(key, variants)
    const variant = variants.get(genre) ?? { genre, tracks: [] }
    variant.tracks.push(toTrackHit(track))
    variants.set(genre, variant)
  }

  const groups = []
  for (const [groupKey, bucket] of buckets) {
    if (bucket.size < 2) continue
    const variants = [...bucket.values()].sort(
      (a, b) => b.tracks.length - a.tracks.length || a.genre.localeCompare(b.genre)
    )
    const trackCount = variants.reduce((n, variant) => n + variant.tracks.length, 0)
    groups.push({ groupKey, trackCount, variants })
  }
  groups.sort((a, b) => b.trackCount - a.trackCount || a.groupKey.localeCompare(b.groupKey))
  return {
    ...emptyResult(),
    genreGroups: groups,
    hitCount: groups.length,
    done: tracks.length,
    total: tracks.length
  }
}
