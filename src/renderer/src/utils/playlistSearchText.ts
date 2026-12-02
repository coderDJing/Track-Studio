import { normalizeSongSearchText, foldSongSearchText, songSearchTerm } from '@shared/songSearchText'

export type PlaylistSearchTextPart = {
  text: string
  matched: boolean
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export const splitPlaylistSearchText = (
  value: string | number,
  query: string | readonly string[]
): PlaylistSearchTextPart[] => {
  const text = String(value)
  const unchanged = [{ text, matched: false }]
  if (!query.length || !text) return unchanged
  const terms = (typeof query === 'string' ? [query] : query).map(songSearchTerm)
  const literal = normalizeSongSearchText(text)
  const folded = foldSongSearchText(literal)
  type Range = { start: number; end: number }
  const hits: Range[] = []

  function collect(normalized: string, needles: string[], fold: boolean) {
    const matches = needles.filter((needle) => needle && normalized.includes(needle))
    if (!matches.length) return
    const sourceRanges: Range[] = []
    for (const { segment, index } of graphemeSegmenter.segment(text)) {
      const original = normalizeSongSearchText(segment)
      const length = fold ? foldSongSearchText(original).length : original.length
      const range = { start: index, end: index + segment.length }
      for (let i = 0; i < length; i++) sourceRanges.push(range)
    }
    for (const needle of matches) {
      let hit = normalized.indexOf(needle)
      while (hit >= 0) {
        hits.push({
          start: sourceRanges[hit].start,
          end: sourceRanges[hit + needle.length - 1].end
        })
        hit = normalized.indexOf(needle, hit + needle.length)
      }
    }
  }

  collect(
    literal,
    terms.map((term) => term.literal),
    false
  )
  collect(
    folded,
    terms
      .filter((term) => folded !== literal || term.folded !== term.literal)
      .map((term) => term.folded),
    true
  )
  if (!hits.length) return unchanged
  const matches: Range[] = []
  for (const hit of hits.sort((a, b) => a.start - b.start)) {
    const prev = matches[matches.length - 1]
    if (prev && hit.start <= prev.end) prev.end = Math.max(prev.end, hit.end)
    else matches.push(hit)
  }
  const parts: PlaylistSearchTextPart[] = []
  let cursor = 0
  for (const range of matches) {
    if (range.start > cursor) {
      parts.push({ text: text.slice(cursor, range.start), matched: false })
    }
    parts.push({ text: text.slice(range.start, range.end), matched: true })
    cursor = range.end
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), matched: false })
  return parts
}
