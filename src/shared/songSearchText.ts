export const normalizeSongSearchText = (value: string | number): string =>
  String(value).normalize('NFKC').toLowerCase()

// Remove accents on Latin letters only. Kana voicing marks and other scripts keep their meaning.
export const foldSongSearchText = (normalized: string): string =>
  normalized
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/[\p{Pd}\p{Pi}\p{Pf}\p{Ps}\p{Pe}'".,/\\_·・!:;?]/gu, '')

export const songSearchTerm = (query: string) => {
  const literal = normalizeSongSearchText(query.trim())
  // Paths, musical keys and punctuation-only searches still support literal matching.
  const folded = /\p{L}/u.test(literal) ? foldSongSearchText(literal) : ''
  return { literal, folded }
}
