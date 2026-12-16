export type DiscogsSearchQuery = {
  catalogNumber?: string
  barcode?: string
  artist?: string
  album?: string
  title?: string
  year?: string
  label?: string
}

export function normalizeText(value?: string | null): string | undefined {
  if (!value || typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** Strip Discogs-style disambiguation suffixes like "Artist (4)". */
export function stripDiscogsDisambiguation(value?: string | null): string | undefined {
  const text = normalizeText(value)
  if (!text) return undefined
  return text.replace(/\s*\(\d+\)\s*$/, '').trim() || undefined
}

export function normalizeDiscogsSearchPayload(payload: {
  filePath: string
  catalogNumber?: string
  barcode?: string
  artist?: string
  album?: string
  title?: string
  year?: string
  label?: string
}): DiscogsSearchQuery & { filePath: string } {
  return {
    filePath: payload.filePath,
    catalogNumber: normalizeText(payload.catalogNumber),
    barcode: normalizeText(payload.barcode),
    artist: normalizeText(payload.artist),
    album: normalizeText(payload.album),
    title: normalizeText(payload.title),
    year: normalizeText(payload.year),
    label: normalizeText(payload.label)
  }
}

/**
 * Build Discogs /database/search query params.
 * Prefer catalog number, then barcode, then artist + album/title.
 */
export function buildDiscogsSearchParams(query: DiscogsSearchQuery): URLSearchParams {
  const params = new URLSearchParams()
  params.set('type', 'release')
  params.set('per_page', '10')
  if (query.catalogNumber) {
    params.set('catalog_number', query.catalogNumber)
    if (query.artist) params.set('artist', query.artist)
    return params
  }
  if (query.barcode) {
    params.set('barcode', query.barcode)
    return params
  }
  if (query.artist) params.set('artist', query.artist)
  if (query.album) params.set('release_title', query.album)
  else if (query.title) params.set('track', query.title)
  if (query.year) params.set('year', query.year)
  if (query.label) params.set('label', query.label)
  if (!query.artist && !query.album && query.title) {
    params.set('q', query.title)
  }
  return params
}

export function hasDiscogsSearchTerms(query: DiscogsSearchQuery): boolean {
  return !!(
    query.catalogNumber ||
    query.barcode ||
    query.artist ||
    query.album ||
    query.title ||
    query.label ||
    query.year
  )
}

export function mapDiscogsStylesToGenre(styles?: string[], genres?: string[]): string | undefined {
  const styleList = (styles || []).map((s) => s.trim()).filter(Boolean)
  const genreList = (genres || []).map((g) => g.trim()).filter(Boolean)
  if (styleList.length) return styleList.join(', ')
  if (genreList.length) return genreList.join(', ')
  return undefined
}

export function isDiscogsTokenMissingError(code?: string): boolean {
  return code === 'DISCOGS_TOKEN_MISSING'
}

export function mapDiscogsErrorToMessageCode(code?: string): string {
  const normalized = String(code || '')
  if (normalized.includes('DISCOGS_TOKEN_MISSING')) return 'DISCOGS_TOKEN_MISSING'
  if (normalized.includes('DISCOGS_TOKEN_INVALID')) return 'DISCOGS_TOKEN_INVALID'
  if (normalized.includes('DISCOGS_RATE_LIMITED')) return 'DISCOGS_RATE_LIMITED'
  if (normalized.includes('DISCOGS_EMPTY_QUERY')) return 'DISCOGS_EMPTY_QUERY'
  if (normalized.includes('DISCOGS_NETWORK')) return 'DISCOGS_NETWORK'
  if (normalized.includes('DISCOGS_TIMEOUT')) return 'DISCOGS_TIMEOUT'
  if (normalized.includes('DISCOGS_ABORTED')) return 'DISCOGS_ABORTED'
  return 'DISCOGS_ERROR'
}
