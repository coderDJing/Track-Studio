import type {
  CollectionHealthCheckResult,
  CollectionHealthIncompleteAlbum,
  CollectionHealthIncompleteAlbumTrack,
  CollectionHealthMissingTrack,
  CollectionHealthTrackHit
} from '../../../shared/collectionHealth'
import { normalizeTagText, positiveTagInt } from '../../../shared/albumIdentity'
import type { LibraryTrack } from './libraryTracks'
import { ignoreKey } from './store'
import { toTrackHit } from './fastChecks'
import type { IncompleteAlbumDecision } from './albumReleaseMatch'

const VA_KEYS = new Set([
  'variousartists',
  'variousartist',
  'various',
  'va',
  '群星',
  '群星合辑',
  '合辑',
  '众星'
])

const MIXED_SET =
  /(?:dj\s*mix|continuous\s+mix|mixed\s+by|megamix|mixtape|mix\s*tape|串烧|混音集|连混|全程混音)/i

export type IncompleteAlbumDraft = {
  group: CollectionHealthIncompleteAlbum
  /** 合辑、群星、混音集：没有唯一发行就不展示。 */
  withheld: boolean
  /** 在线检索用的艺人名。空字符串表示不检索。 */
  lookupArtist: string
  /** 含已忽略曲目，用来核对发行曲目表，避免忽略一首后对错版本。 */
  ownedForMatch: Array<{ trackNo: number | null; title: string }>
  ignored: CollectionHealthTrackHit[]
}

type Prepared = {
  track: LibraryTrack
  album: string
  albumKey: string
  albumArtist: string
  trackArtist: string
  trackNo: number | null
  trackTotal: number | null
  discNo: number | null
  pending: boolean
}

const compactName = (value: string): string => normalizeTagText(value).replace(/[.\s/'’]+/g, '')

export const isVariousArtistsName = (value: string): boolean => {
  const compact = compactName(value)
  if (!compact) return false
  return VA_KEYS.has(compact) || compact.includes('variousartists') || value.includes('群星')
}

export const isMixedSetText = (value: string): boolean => MIXED_SET.test(value)

const prepare = (track: LibraryTrack): Prepared | null => {
  const album = track.album.replace(/^\s+|\s+$/g, '')
  const albumKey = normalizeTagText(album)
  if (!albumKey) return null
  return {
    track,
    album,
    albumKey,
    albumArtist: (track.albumArtist ?? '').trim(),
    trackArtist: track.artist.trim(),
    trackNo: positiveTagInt(track.trackNo),
    trackTotal: positiveTagInt(track.trackTotal),
    discNo: positiveTagInt(track.discNo),
    pending: track.albumIdentityPending === true
  }
}

const mostCommon = (values: string[]): string => {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return (
    [...counts.entries()].sort(
      (left, right) => right[1] - left[1] || left[0].localeCompare(right[0])
    )[0]?.[0] ?? ''
  )
}

const agreedTotal = (tracks: Prepared[]): number | null => {
  const values = [
    ...new Set(
      tracks.map((track) => track.trackTotal).filter((value): value is number => value !== null)
    )
  ]
  return values.length === 1 ? values[0] : null
}

const isLocalSingle = (tracks: Prepared[]): boolean => {
  if (tracks.length === 1) {
    const total = agreedTotal(tracks)
    return total === null || total <= 1
  }
  const totals = tracks
    .map((track) => track.trackTotal)
    .filter((value): value is number => value !== null)
  return totals.length > 0 && totals.every((value) => value === 1)
}

/** 曲号有重复时标签不可靠，整组不报。缺号只报 min 和 max 之间的空洞；有一致的总数时才补开头和结尾。 */
const findGaps = (tracks: Prepared[]): { missing: number[]; shortfall: number } | null => {
  const unnumbered = tracks.filter((track) => track.trackNo === null)
  const numbers = tracks
    .map((track) => track.trackNo)
    .filter((value): value is number => value !== null)
  if (new Set(numbers).size !== numbers.length) return null
  const total = agreedTotal(tracks)
  if (unnumbered.length > 0 || numbers.length === 0) {
    if (total !== null && total > tracks.length) {
      return { missing: [], shortfall: total - tracks.length }
    }
    return null
  }
  const present = new Set(numbers)
  const max = Math.max(...numbers)
  const min = Math.min(...numbers)
  const missing: number[] = []
  if (total !== null && total >= max && total > numbers.length) {
    for (let number = 1; number <= total; number += 1) {
      if (!present.has(number)) missing.push(number)
    }
  } else {
    for (let number = min + 1; number < max; number += 1) {
      if (!present.has(number)) missing.push(number)
    }
  }
  return missing.length ? { missing, shortfall: 0 } : null
}

const toAlbumTrack = (track: Prepared): CollectionHealthIncompleteAlbumTrack => ({
  ...toTrackHit(track.track),
  trackNo: track.trackNo
})

const discKey = (discNo: number | null): string => (discNo === null ? 'none' : String(discNo))

const buildDiscGroup = (
  albumKey: string,
  artistKey: string,
  lookupArtist: string,
  withheld: boolean,
  tracks: Prepared[],
  ignoredKeys: ReadonlySet<string>
): IncompleteAlbumDraft | null => {
  if (isLocalSingle(tracks)) return null
  const gaps = findGaps(tracks)
  if (!gaps) return null
  const active: Prepared[] = []
  const ignored: CollectionHealthTrackHit[] = []
  for (const track of tracks) {
    if (
      ignoredKeys.has(ignoreKey(track.track.listRoot, track.track.filePath, 'incompleteAlbums'))
    ) {
      ignored.push(toTrackHit(track.track))
    } else {
      active.push(track)
    }
  }
  const discNo = tracks.every((track) => track.discNo === tracks[0]?.discNo)
    ? (tracks[0]?.discNo ?? null)
    : null
  const missing: CollectionHealthMissingTrack[] = gaps.missing.map((trackNo) => ({ trackNo }))
  const group: CollectionHealthIncompleteAlbum = {
    kind: 'incompleteAlbum',
    groupKey: `${albumKey}\u0000${artistKey}\u0000${discKey(discNo)}`,
    album: mostCommon(tracks.map((track) => track.album)),
    albumArtist: lookupArtist,
    discNo,
    trackCount: active.length,
    trackTotal: agreedTotal(tracks),
    missing,
    shortfall: gaps.shortfall,
    tracks: active
      .map(toAlbumTrack)
      .sort(
        (left, right) =>
          (left.trackNo ?? Number.MAX_SAFE_INTEGER) - (right.trackNo ?? Number.MAX_SAFE_INTEGER) ||
          (left.title || left.fileName).localeCompare(right.title || right.fileName)
      )
  }
  return {
    group,
    withheld,
    lookupArtist: withheld && !lookupArtist ? '' : lookupArtist,
    ownedForMatch: tracks.map((track) => ({ trackNo: track.trackNo, title: track.track.title })),
    ignored
  }
}

const artistSpreadIsCompilation = (tracks: Prepared[]): boolean => {
  const artists = new Set(
    tracks.map((track) => normalizeTagText(track.trackArtist)).filter(Boolean)
  )
  return tracks.length >= 4 && artists.size >= 4 && artists.size / tracks.length >= 0.5
}

const draftsForAlbum = (
  albumKey: string,
  tracks: Prepared[],
  ignoredKeys: ReadonlySet<string>
): IncompleteAlbumDraft[] => {
  if (tracks.some((track) => track.pending)) return []
  const artistTags = new Set(tracks.map((track) => normalizeTagText(track.albumArtist)))
  if (artistTags.size > 1 && artistTags.has('')) return []
  const byArtist = new Map<string, Prepared[]>()
  for (const track of tracks) {
    const key = normalizeTagText(track.albumArtist)
    const list = byArtist.get(key)
    if (list) list.push(track)
    else byArtist.set(key, [track])
  }
  const drafts: IncompleteAlbumDraft[] = []
  for (const [artistKey, artistTracks] of byArtist) {
    const albumArtist = mostCommon(artistTracks.map((track) => track.albumArtist).filter(Boolean))
    const trackArtists = [
      ...new Set(artistTracks.map((track) => normalizeTagText(track.trackArtist)).filter(Boolean))
    ]
    const sharedTrackArtist =
      !albumArtist && trackArtists.length === 1
        ? mostCommon(artistTracks.map((track) => track.trackArtist).filter(Boolean))
        : ''
    const lookupArtist = albumArtist || sharedTrackArtist
    const mixed = artistTracks.some(
      (track) => isMixedSetText(track.album) || isMixedSetText(track.track.genre ?? '')
    )
    const various =
      isVariousArtistsName(albumArtist) ||
      mixed ||
      (!albumArtist && !sharedTrackArtist && artistSpreadIsCompilation(artistTracks))
    const discNumbers = new Set(artistTracks.map((track) => track.discNo))
    if (discNumbers.size > 1 && discNumbers.has(null)) continue
    const byDisc = new Map<string, Prepared[]>()
    for (const track of artistTracks) {
      const key = discKey(discNumbers.size === 1 && discNumbers.has(null) ? null : track.discNo)
      const list = byDisc.get(key)
      if (list) list.push(track)
      else byDisc.set(key, [track])
    }
    for (const discTracks of byDisc.values()) {
      const draft = buildDiscGroup(
        albumKey,
        various
          ? `va:${artistKey || 'mixed'}`
          : artistKey || `ta:${normalizeTagText(lookupArtist)}`,
        various ? (isVariousArtistsName(albumArtist) ? albumArtist : lookupArtist) : lookupArtist,
        various,
        discTracks,
        ignoredKeys
      )
      if (draft) drafts.push(draft)
    }
  }
  return drafts
}

export function analyzeIncompleteAlbums(
  tracks: LibraryTrack[],
  ignoredKeys: ReadonlySet<string>
): IncompleteAlbumDraft[] {
  const buckets = new Map<string, Prepared[]>()
  for (const track of tracks) {
    const prepared = prepare(track)
    if (!prepared) continue
    const list = buckets.get(prepared.albumKey)
    if (list) list.push(prepared)
    else buckets.set(prepared.albumKey, [prepared])
  }
  const drafts: IncompleteAlbumDraft[] = []
  for (const [albumKey, albumTracks] of buckets) {
    drafts.push(...draftsForAlbum(albumKey, albumTracks, ignoredKeys))
  }
  drafts.sort(
    (left, right) =>
      right.group.missing.length +
        right.group.shortfall -
        (left.group.missing.length + left.group.shortfall) ||
      left.group.album.localeCompare(right.group.album)
  )
  return drafts
}

const applyTitles = (
  group: CollectionHealthIncompleteAlbum,
  titles: Readonly<Record<number, string>>
): CollectionHealthIncompleteAlbum => ({
  ...group,
  missing: group.missing.map((item) => {
    const title = titles[item.trackNo]
    return title ? { ...item, title } : item
  })
})

export function projectIncompleteAlbumCheck(
  drafts: readonly IncompleteAlbumDraft[],
  decisions: ReadonlyMap<string, IncompleteAlbumDecision>,
  tracks: readonly LibraryTrack[]
): CollectionHealthCheckResult {
  const groups: CollectionHealthIncompleteAlbum[] = []
  const ignoredTracks: CollectionHealthTrackHit[] = []
  for (const draft of drafts) {
    const decision = decisions.get(draft.group.groupKey)
    if (decision?.kind === 'suppress') {
      ignoredTracks.push(...draft.ignored)
      continue
    }
    if (decision?.kind === 'drop') {
      ignoredTracks.push(...draft.ignored)
      continue
    }
    if (draft.withheld && decision?.kind !== 'named') {
      ignoredTracks.push(...draft.ignored)
      continue
    }
    const group =
      decision?.kind === 'named' ? applyTitles(draft.group, decision.titles) : draft.group
    if (group.tracks.length === 0) {
      ignoredTracks.push(...draft.ignored)
      continue
    }
    groups.push(group)
    ignoredTracks.push(...draft.ignored)
  }
  const pending = tracks.filter((track) => track.albumIdentityPending === true).length
  ignoredTracks.sort((left, right) =>
    (left.title || left.fileName).localeCompare(right.title || right.fileName)
  )
  return {
    status: pending > 0 ? 'working' : 'ready',
    hitCount: groups.length,
    ignoredCount: ignoredTracks.length,
    trackHits: [],
    ignoredTracks,
    albumGroups: [],
    incompleteAlbums: groups,
    duplicateGroups: [],
    done: tracks.length - pending,
    total: tracks.length
  }
}

export function buildIncompleteAlbumCheck(
  tracks: LibraryTrack[],
  ignoredKeys: ReadonlySet<string>,
  decisions: ReadonlyMap<string, IncompleteAlbumDecision> = new Map()
): CollectionHealthCheckResult {
  return projectIncompleteAlbumCheck(
    analyzeIncompleteAlbums(tracks, ignoredKeys),
    decisions,
    tracks
  )
}
