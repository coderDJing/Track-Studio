import type { ISimilarTrackItem } from '../types/globals'

type TrackIdentity = Pick<ISimilarTrackItem, 'artist' | 'title' | 'recordingMbid'>

export const normalizeSimilarTrackText = (value?: string | null): string =>
  (typeof value === 'string' ? value : '').normalize('NFKC').trim().replace(/\s+/g, ' ')

export const normalizeSimilarTrackKey = (value?: string | null): string =>
  normalizeSimilarTrackText(value).toLowerCase()

const textKey = (track: TrackIdentity) =>
  JSON.stringify([normalizeSimilarTrackKey(track.artist), normalizeSimilarTrackKey(track.title)])

export function similarTrackBlockKeys(track: Partial<TrackIdentity>): string[] {
  const mbid = normalizeSimilarTrackKey(track.recordingMbid)
  const artist = normalizeSimilarTrackKey(track.artist)
  const title = normalizeSimilarTrackKey(track.title)
  return [
    ...(mbid ? [`mbid:${mbid}`] : []),
    ...(artist && title ? [`text:${artist}:${title}`] : [])
  ]
}

export function excludeSimilarTrackSeeds(seeds: TrackIdentity[]) {
  const ids = new Set<string>()
  const allTitles = new Set<string>()
  const unverifiedTitles = new Set<string>()
  for (const seed of seeds) {
    if (!normalizeSimilarTrackKey(seed.artist) || !normalizeSimilarTrackKey(seed.title)) continue
    const id = normalizeSimilarTrackKey(seed.recordingMbid)
    const title = textKey(seed)
    allTitles.add(title)
    if (id) ids.add(id)
    else unverifiedTitles.add(title)
  }
  return (track: TrackIdentity) => {
    const id = normalizeSimilarTrackKey(track.recordingMbid)
    const title = textKey(track)
    return id ? !ids.has(id) && !unverifiedTitles.has(title) : !allTitles.has(title)
  }
}

const percent = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0

export function scoreSimilarTrack(track: ISimilarTrackItem): number {
  const listenBrainz = track.sourceScores?.listenbrainz
  const lastFm = track.sourceScores?.lastfm
  return typeof listenBrainz === 'number' && typeof lastFm === 'number'
    ? percent(listenBrainz * 0.55 + lastFm * 0.35 + 10)
    : percent(listenBrainz ?? lastFm ?? track.score)
}

export function mergeSimilarTrackMatches(
  contributions: Iterable<{ track: ISimilarTrackItem; seedKey?: string }>
) {
  const knownByText = new Map<string, Set<string>>()
  const entries = [...contributions]
  for (const { track } of entries) {
    const id = normalizeSimilarTrackKey(track.recordingMbid)
    if (!id) continue
    const key = textKey(track)
    const known = knownByText.get(key) ?? new Set<string>()
    known.add(id)
    knownByText.set(key, known)
  }

  const matches = new Map<string, { track: ISimilarTrackItem; seeds: Set<string> }>()
  for (const { track: incoming, seedKey } of entries) {
    const text = textKey(incoming)
    const known = knownByText.get(text)
    const id =
      normalizeSimilarTrackKey(incoming.recordingMbid) || (known?.size === 1 ? [...known][0] : '')
    const key = id ? `mbid:${id}` : `text:${text}`
    let existing = matches.get(key)
    if (!existing) {
      existing = {
        track: {
          ...incoming,
          id: key,
          recordingMbid: id || undefined,
          sources: [],
          sourceScores: {},
          sourceUrls: {}
        },
        seeds: new Set()
      }
      matches.set(key, existing)
    }
    const { track, seeds } = existing
    if (seedKey) seeds.add(seedKey)
    track.album ||= incoming.album
    track.coverUrl ||= incoming.coverUrl
    track.artistMbid ||= incoming.artistMbid
    track.releaseMbid ||= incoming.releaseMbid
    track.score = Math.max(percent(track.score), percent(incoming.score))
    const scores = track.sourceScores ?? (track.sourceScores = {})
    const urls = track.sourceUrls ?? (track.sourceUrls = {})
    for (const source of incoming.sources) {
      if (!track.sources.includes(source)) track.sources.push(source)
      const score = incoming.sourceScores?.[source]
      if (score !== undefined) scores[source] = Math.max(scores[source] ?? 0, percent(score))
      urls[source] ||= incoming.sourceUrls?.[source]
    }
  }
  return [...matches.values()].map(({ track, seeds }) => ({
    track: { ...track, score: scoreSimilarTrack(track) },
    seedKeys: [...seeds]
  }))
}
