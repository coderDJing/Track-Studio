import { normalizeTagText } from '../../../shared/albumIdentity'

/** 在线曲名只在唯一、且和库里已有曲目对得上的发行上使用。对不上就只留本地缺口。 */
export type OfficialReleaseTrack = {
  discNo: number
  trackNo: number
  title: string
}

export type OfficialRelease = {
  id: string
  source: 'musicbrainz' | 'discogs'
  title: string
  artist: string
  primaryType: string
  compilation: boolean
  tracks: OfficialReleaseTrack[]
}

export type ReleaseLookupResult = {
  status: 'ok' | 'failed' | 'ambiguous'
  releases: OfficialRelease[]
}

export type IncompleteAlbumDecision =
  | { kind: 'local' }
  | { kind: 'named'; titles: Record<number, string> }
  | { kind: 'suppress' }
  | { kind: 'drop' }

export type AlbumMatchInput = {
  album: string
  albumArtist: string
  discNo: number | null
  trackTotal: number | null
  withheld: boolean
  owned: Array<{ trackNo: number | null; title: string }>
  missingTrackNos: number[]
}

const EDITION =
  /\((?:[^)]*\b(?:remaster(?:ed)?|stereo|mono|explicit|clean|album version|original mix|original version)\b[^)]*)\)/gi

export function canonicalReleaseTitle(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(EDITION, ' ')
    .replace(/\[[^\]]*]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

const sameTag = (left: string, right: string): boolean => {
  const a = normalizeTagText(left)
  const b = normalizeTagText(right)
  return a.length > 0 && a === b
}

const tracksOnDisc = (
  release: OfficialRelease,
  discNo: number | null
): OfficialReleaseTrack[] | null => {
  const discs = new Set(release.tracks.map((track) => track.discNo))
  if (discNo === null) {
    if (discs.size !== 1) return null
    return release.tracks
  }
  const tracks = release.tracks.filter((track) => track.discNo === discNo)
  return tracks.length ? tracks : null
}

const releaseFits = (
  input: AlbumMatchInput,
  release: OfficialRelease
): OfficialReleaseTrack[] | null => {
  if (!sameTag(release.title, input.album) || !sameTag(release.artist, input.albumArtist))
    return null
  if (input.withheld) {
    if (!release.compilation) return null
  } else if (release.compilation) {
    return null
  }
  const discTracks = tracksOnDisc(release, input.discNo)
  if (!discTracks) return null
  const byNumber = new Map<number, OfficialReleaseTrack>()
  for (const track of discTracks) {
    if (byNumber.has(track.trackNo)) return null
    byNumber.set(track.trackNo, track)
  }
  if (input.trackTotal !== null && byNumber.size !== input.trackTotal) return null
  let compared = 0
  for (const owned of input.owned) {
    if (owned.trackNo === null) continue
    const title = canonicalReleaseTitle(owned.title)
    if (!title) continue
    const official = byNumber.get(owned.trackNo)
    if (!official || canonicalReleaseTitle(official.title) !== title) return null
    compared += 1
  }
  if (compared === 0) return null
  for (const trackNo of input.missingTrackNos) {
    if (!byNumber.has(trackNo)) return null
  }
  return discTracks
}

const agreedMissingTitles = (
  fitted: Array<{ tracks: OfficialReleaseTrack[] }>,
  missingTrackNos: number[]
): Record<number, string> | null => {
  const titles: Record<number, string> = {}
  for (const trackNo of missingTrackNos) {
    const names = fitted.map((release) => {
      const track = release.tracks.find((item) => item.trackNo === trackNo)
      return track ? { raw: track.title, key: canonicalReleaseTitle(track.title) } : null
    })
    if (names.some((name) => !name?.key)) return null
    const key = names[0]?.key
    if (!key || names.some((name) => name?.key !== key)) return null
    titles[trackNo] = names[0]?.raw ?? ''
  }
  return titles
}

export function decideOnlineMatch(
  input: AlbumMatchInput,
  lookups: readonly ReleaseLookupResult[]
): IncompleteAlbumDecision {
  const keepLocal = (): IncompleteAlbumDecision =>
    input.withheld ? { kind: 'drop' } : { kind: 'local' }
  if (!input.albumArtist.trim()) return keepLocal()
  if (lookups.length === 0 || lookups.some((lookup) => lookup.status === 'ambiguous'))
    return keepLocal()
  const usable = lookups.filter((lookup) => lookup.status === 'ok')
  if (!usable.length) return keepLocal()
  const fitted = usable
    .flatMap((lookup) => lookup.releases)
    .map((release) => {
      const tracks = releaseFits(input, release)
      return tracks ? { release, tracks } : null
    })
    .filter((item): item is { release: OfficialRelease; tracks: OfficialReleaseTrack[] } => !!item)
  if (!fitted.length) return keepLocal()
  const singles = fitted.filter((item) => item.release.primaryType.toLowerCase() === 'single')
  if (singles.length === fitted.length) return { kind: 'suppress' }
  if (singles.length > 0) return keepLocal()
  if (!input.missingTrackNos.length) return { kind: 'named', titles: {} }
  const titles = agreedMissingTitles(fitted, input.missingTrackNos)
  if (!titles) return keepLocal()
  return { kind: 'named', titles }
}

type Json = Record<string, unknown>

const isJson = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

const jsonArray = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : [])

const artistCredit = (credit: unknown): string => {
  if (!Array.isArray(credit)) return ''
  return credit
    .map((entry) => {
      const item = isJson(entry) ? entry : null
      const artist = isJson(item?.artist) ? item.artist : null
      const name = text(item?.name) || text(artist?.name)
      return `${name}${text(item?.joinphrase)}`
    })
    .join('')
    .trim()
}

const positive = (value: unknown): number | null => {
  const number = typeof value === 'number' ? value : Number(text(value))
  return Number.isInteger(number) && number > 0 && number <= 99 ? number : null
}

export type ReleaseSearchSelection = {
  status: 'ok' | 'ambiguous'
  ids: string[]
}

const selectIds = (
  exactCount: number,
  returned: number,
  total: number,
  ids: string[]
): ReleaseSearchSelection => {
  if (exactCount === 0) return { status: 'ok', ids: [] }
  if (exactCount > 3) return { status: 'ambiguous', ids: [] }
  if (exactCount === returned && total > returned) return { status: 'ambiguous', ids: [] }
  return { status: 'ok', ids }
}

export function selectMusicBrainzReleaseIds(
  payload: unknown,
  album: string,
  artist: string
): ReleaseSearchSelection {
  const body = isJson(payload) ? payload : {}
  const releases = jsonArray(body.releases)
  const exact = releases.filter(
    (release) =>
      sameTag(text(release.title), album) && sameTag(artistCredit(release['artist-credit']), artist)
  )
  const total = typeof body['release-count'] === 'number' ? body['release-count'] : releases.length
  return selectIds(
    exact.length,
    releases.length,
    total,
    exact.map((release) => text(release.id)).filter(Boolean)
  )
}

export function parseMusicBrainzRelease(payload: unknown): OfficialRelease | null {
  const release = isJson(payload) ? payload : null
  if (!release) return null
  const id = text(release.id)
  const title = text(release.title)
  const artist = artistCredit(release['artist-credit'])
  if (!id || !title || !artist) return null
  const group = isJson(release['release-group']) ? release['release-group'] : {}
  const secondary = Array.isArray(group['secondary-types'])
    ? group['secondary-types'].filter((item): item is string => typeof item === 'string')
    : []
  const tracks: OfficialReleaseTrack[] = []
  for (const medium of jsonArray(release.media)) {
    const discNo = positive(medium.position) ?? 1
    for (const track of jsonArray(medium.tracks)) {
      const numberText = text(track.number)
      const trackNo = numberText ? positive(numberText) : positive(track.position)
      const trackTitle = text(track.title)
      if (!trackNo || !trackTitle) continue
      tracks.push({ discNo, trackNo, title: trackTitle })
    }
  }
  if (!tracks.length) return null
  return {
    id,
    source: 'musicbrainz',
    title,
    artist,
    primaryType: text(group['primary-type']),
    compilation: secondary.some((item) => item.toLowerCase() === 'compilation'),
    tracks
  }
}

const discogsArtistFromTitle = (title: string): { artist: string; album: string } => {
  const parts = title.split(' - ')
  if (parts.length < 2) return { artist: '', album: title.trim() }
  return { artist: parts[0]?.trim() ?? '', album: parts.slice(1).join(' - ').trim() }
}

export function selectDiscogsReleaseIds(
  payload: unknown,
  album: string,
  artist: string
): ReleaseSearchSelection {
  const body = isJson(payload) ? payload : {}
  const results = jsonArray(body.results).filter(
    (item) => text(item.type) === 'release' || !text(item.type)
  )
  const exact = results.filter((item) => {
    const split = discogsArtistFromTitle(text(item.title))
    return sameTag(split.album, album) && sameTag(split.artist, artist)
  })
  const pagination = isJson(body.pagination) ? body.pagination : {}
  const total = typeof pagination.items === 'number' ? pagination.items : results.length
  return selectIds(
    exact.length,
    results.length,
    total,
    exact
      .map((item) => (typeof item.id === 'number' ? String(item.id) : text(item.id)))
      .filter(Boolean)
  )
}

const discogsPosition = (position: string): { discNo: number; trackNo: number } | null => {
  const multi = position.match(/^(\d+)\s*[-.]\s*(\d+)$/)
  if (multi) {
    const discNo = positive(multi[1])
    const trackNo = positive(multi[2])
    return discNo && trackNo ? { discNo, trackNo } : null
  }
  if (/^\d+$/.test(position)) {
    const trackNo = positive(position)
    return trackNo ? { discNo: 1, trackNo } : null
  }
  return null
}

export function parseDiscogsRelease(payload: unknown): OfficialRelease | null {
  const release = isJson(payload) ? payload : null
  if (!release) return null
  const id = typeof release.id === 'number' ? String(release.id) : text(release.id)
  const title = text(release.title)
  const artists = jsonArray(release.artists)
    .map((artist) => text(artist.name).replace(/\s+\(\d+\)$/, ''))
    .filter(Boolean)
  const artist = artists.join(', ')
  if (!id || !title || !artist) return null
  const formats = jsonArray(release.formats)
  const formatNames = formats.map((format) => text(format.name).toLowerCase())
  const descriptions = formats.flatMap((format) =>
    Array.isArray(format.descriptions)
      ? format.descriptions.filter((item): item is string => typeof item === 'string')
      : []
  )
  const compilation =
    formatNames.includes('compilation') ||
    descriptions.some((item) => item.toLowerCase() === 'compilation')
  const primaryType = formatNames.includes('single')
    ? 'Single'
    : formatNames.includes('album')
      ? 'Album'
      : formatNames.includes('ep')
        ? 'EP'
        : ''
  const tracks: OfficialReleaseTrack[] = []
  for (const track of jsonArray(release.tracklist)) {
    const type = (text(track.type_) || text(track.type) || 'track').toLowerCase()
    if (type && type !== 'track') continue
    const position = discogsPosition(text(track.position))
    const trackTitle = text(track.title)
    if (!position || !trackTitle) continue
    tracks.push({ discNo: position.discNo, trackNo: position.trackNo, title: trackTitle })
  }
  if (!tracks.length) return null
  return {
    id,
    source: 'discogs',
    title,
    artist,
    primaryType,
    compilation,
    tracks
  }
}
