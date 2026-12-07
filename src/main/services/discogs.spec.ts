import { describe, expect, it } from 'vitest'
import {
  buildDiscogsSearchParams,
  hasDiscogsSearchTerms,
  mapDiscogsErrorToMessageCode,
  mapDiscogsStylesToGenre,
  normalizeDiscogsSearchPayload,
  stripDiscogsDisambiguation
} from './discogsQuery'

describe('discogs search query construction', () => {
  it('prefers catalog number over artist/album', () => {
    const params = buildDiscogsSearchParams({
      catalogNumber: 'ABC-123',
      artist: 'Artist',
      album: 'Album',
      title: 'Track'
    })
    expect(params.get('type')).toBe('release')
    expect(params.get('catalog_number')).toBe('ABC-123')
    expect(params.get('artist')).toBe('Artist')
    expect(params.get('release_title')).toBeNull()
    expect(params.get('track')).toBeNull()
  })

  it('uses barcode when catalog number is absent', () => {
    const params = buildDiscogsSearchParams({
      barcode: '0123456789012',
      artist: 'Artist',
      album: 'Album'
    })
    expect(params.get('barcode')).toBe('0123456789012')
    expect(params.get('artist')).toBeNull()
    expect(params.get('release_title')).toBeNull()
  })

  it('falls back to artist + album, then track title', () => {
    const withAlbum = buildDiscogsSearchParams({
      artist: 'Basement Jaxx',
      album: 'Rooty',
      title: "Where's Your Head At"
    })
    expect(withAlbum.get('artist')).toBe('Basement Jaxx')
    expect(withAlbum.get('release_title')).toBe('Rooty')
    expect(withAlbum.get('track')).toBeNull()

    const titleOnly = buildDiscogsSearchParams({ title: 'One More Time' })
    expect(titleOnly.get('q')).toBe('One More Time')
    expect(titleOnly.get('track')).toBe('One More Time')
  })

  it('reports empty queries and trims blanks', () => {
    expect(hasDiscogsSearchTerms({})).toBe(false)
    expect(hasDiscogsSearchTerms({ artist: 'A' })).toBe(true)
    expect(
      hasDiscogsSearchTerms(
        normalizeDiscogsSearchPayload({
          filePath: '/a.mp3',
          catalogNumber: '  '
        })
      )
    ).toBe(false)
  })
})

describe('discogs field mapping', () => {
  it('maps styles before broader genres', () => {
    expect(mapDiscogsStylesToGenre(['Techno'], ['Electronic'])).toBe('Techno')
    expect(mapDiscogsStylesToGenre([], ['Electronic', 'Hip Hop'])).toBe('Electronic, Hip Hop')
    expect(mapDiscogsStylesToGenre(['House', 'Deep House'], ['Electronic'])).toBe(
      'House, Deep House'
    )
  })

  it('strips Discogs numeric disambiguation', () => {
    expect(stripDiscogsDisambiguation('Warp Records (2)')).toBe('Warp Records')
    expect(stripDiscogsDisambiguation('Aphex Twin')).toBe('Aphex Twin')
  })

  it('maps missing-token errors without leaking secrets', () => {
    expect(mapDiscogsErrorToMessageCode('DISCOGS_TOKEN_MISSING')).toBe('DISCOGS_TOKEN_MISSING')
    expect(mapDiscogsErrorToMessageCode('Error: DISCOGS_TOKEN_INVALID')).toBe(
      'DISCOGS_TOKEN_INVALID'
    )
  })
})
