import {
  cleanLine,
  fieldPairs,
  isVersion,
  near,
  normalize,
  parseIdentity,
  signature,
  stripNumber,
  versionKey,
  withoutExt
} from './pastedSetIdentity'

export interface SetMatchTrack {
  filePath: string
  fileName: string
  title: string
  artist: string
  duration: string
  songListUUID: string
  songListPath: string
}
export interface SetMatchRow {
  line: string
  position: number
  candidates: SetMatchTrack[]
  reason: 'matched' | 'choose' | 'version' | 'missing'
}

function fileFields(stem: string, artist: string) {
  const pairs = fieldPairs(stem)
  const tagged = normalize(stripNumber(artist))
  if (tagged) {
    const forward = pairs.find((p) => normalize(stripNumber(p.left)) === tagged)
    if (forward) return { title: forward.right, artist }
    const reverse = pairs.find((p) => normalize(stripNumber(p.right)) === tagged)
    if (reverse) return { title: reverse.left, artist }
    return { title: stem, artist }
  }
  const pair = pairs.find((p) => p.spaced) || (pairs.length === 1 ? pairs[0] : undefined)
  return pair ? { title: pair.right, artist: pair.left } : { title: stem, artist }
}

function songIdentity(track: SetMatchTrack) {
  const stem = stripNumber(withoutExt(track.fileName).normalize('NFKC'))
  const file = fileFields(stem, track.artist)
  const hasTitle = !!track.title && track.title !== track.fileName && track.title !== stem
  const identity = parseIdentity(hasTitle ? track.title : file.title, file.artist)
  if (!hasTitle) return identity
  let fileTitle = file.title
  // Some DJ exports truncate a filename in the middle of the tagged version label.
  const partial = fileTitle.match(/[(\[]([^()[\]]+)$/)
  if (
    partial &&
    [...track.title.matchAll(/[(\[]([^()[\]]+)[)\]]/g)].some((m) =>
      normalize(m[1]).startsWith(normalize(partial[1]))
    )
  ) {
    fileTitle = fileTitle.slice(0, partial.index)
  }
  const fromFile = parseIdentity(fileTitle, file.artist)
  for (const version of fromFile.versions) identity.versions.add(version)
  for (const guest of fromFile.guests) identity.guests.add(guest)
  if (fromFile.title.startsWith(identity.title + ' ')) {
    const extra = fromFile.title.slice(identity.title.length + 1)
    if (isVersion(extra)) identity.versions.add(versionKey(extra))
    else if (/^(?:part|pt|vol|volume|chapter|disc|cd)\s+\S+$/i.test(extra))
      identity.title = fromFile.title
    else if (fromFile.versions.has('remix')) {
      identity.versions.delete('remix')
      identity.versions.add(extra + ' remix')
    }
  }
  return identity
}

function readingsFor(line: string) {
  const clean = cleanLine(line)
  const readings = [parseIdentity(clean, '')]
  const add = (title: string, artist: string) => {
    // A missing title tag is often exported literally as "Artist - Title.mp3".
    if (/\.(?:mp3|wav|flac|aiff?|m4a|aac|ogg|opus)$/i.test(title)) {
      title = fileFields(withoutExt(title), artist).title
    }
    readings.push(parseIdentity(title, artist))
  }
  for (const { left, right } of fieldPairs(clean)) {
    add(right, left)
    add(left, right)
  }
  return readings
}

type Indexed = {
  track: SetMatchTrack
  title: string
  artist: string
  versions: string
  guests: string
}
type Hit = { track: SetMatchTrack; rank: number; auto: boolean; compatible: boolean }

export function createSetMatcher(catalog: SetMatchTrack[]) {
  const byTitle = new Map<string, Indexed[]>()
  const byArtist = new Map<string, Indexed[]>()
  for (const track of catalog) {
    const { title, artist, versions, guests } = songIdentity(track)
    const item = { track, title, artist, versions: signature(versions), guests: signature(guests) }
    for (const [index, key] of [
      [byTitle, title],
      [byArtist, artist]
    ] as const) {
      if (!key) continue
      const bucket = index.get(key)
      if (bucket) bucket.push(item)
      else index.set(key, [item])
    }
  }
  return (line: string, position: number): SetMatchRow => {
    const hits = new Map<string, Hit>()
    for (const reading of readingsFor(line)) {
      const { title, artist } = reading
      if (!title) continue
      const requested = signature(reading.versions)
      const guests = signature(reading.guests)
      const candidates = new Set([...(byTitle.get(title) || []), ...(byArtist.get(artist) || [])])
      for (const item of candidates) {
        if (!near(title, item.title) || (artist && !near(artist, item.artist))) continue
        const compatible =
          (!requested || requested === item.versions) && (!guests || guests === item.guests)
        const rank =
          (compatible ? 100 : 0) +
          (artist ? 20 : 0) +
          (artist === item.artist ? 4 : 0) +
          (title === item.title ? 4 : 0)
        const auto =
          !!artist &&
          compatible &&
          guests === item.guests &&
          (requested === item.versions || item.versions === 'original') &&
          (title === item.title || artist === item.artist)
        const prior = hits.get(item.track.filePath)
        if (!prior || rank > prior.rank)
          hits.set(item.track.filePath, { track: item.track, rank, compatible, auto })
      }
    }
    const sorted = [...hits.values()].sort(
      (a, b) => b.rank - a.rank || a.track.filePath.localeCompare(b.track.filePath)
    )
    const compatible = sorted.filter((h) => h.compatible)
    const reason = !sorted.length
      ? 'missing'
      : !compatible.length
        ? 'version'
        : compatible.length === 1 && compatible[0].auto
          ? 'matched'
          : 'choose'
    return {
      line,
      position,
      reason,
      candidates: (compatible.length ? compatible : sorted).map((h) => h.track)
    }
  }
}
