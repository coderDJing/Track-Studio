// pnpm exec vitest run scripts/export_song_energy_pggt_catalog.spec.ts
import { describe, expect, it } from 'vitest'
import { catalogMetadata, scoredHashes } from './export_song_energy_pggt_catalog'

const sha256 = 'b'.repeat(64)
const original = { v18: { version: 18, energy: 61 }, v19: { version: 19, energy: 62 } }
const row = { sha256, ...original }
const library = { sampleRate: 32000, gainDb: 0, tracks: [row] }
const demo = { sampleRate: 32000, tracks: [{ sha256, fileName: '../../bad.mp3', original }] }

describe('PGGT local catalog', () => {
  it('selects hashes by source and validates original paired scores', () => {
    expect(scoredHashes(library, 'library')).toEqual(new Set([sha256]))
    expect(scoredHashes(demo, 'demo')).toEqual(new Set([sha256]))
    expect(() => scoredHashes(library, 'demo')).toThrow()
    expect(() => scoredHashes(demo, 'library')).toThrow()
    for (const invalid of [
      { ...library, tracks: [row, row] },
      { ...library, gainDb: -12 },
      { ...library, tracks: [{ ...row, sha256: 'invalid' }] },
      { ...library, tracks: [{ ...row, v19: row.v18 }] },
      { ...library, tracks: [{ ...row, v18: { version: 18, energy: NaN } }] }
    ])
      expect(() => scoredHashes(invalid, 'library')).toThrow()
  })

  it('retains mix names and treats a single explicit track ID as additional evidence', () => {
    const id = 'A0'.repeat(11)
    const metadata = catalogMetadata(' AC/DC ', '  Test  (Extended Mix) ', 216.2, {
      tags: [
        { id: 'TXXX:SPOTIFY_TRACK_ID', value: id },
        { id: 'spotify_uri', value: 'spotify:track:' + id },
        { id: 'COMMENT', value: 'private note' }
      ]
    })
    expect(metadata).toEqual({
      artist: 'AC/DC',
      title: 'Test (Extended Mix)',
      duration: 216.2,
      spotifyId: id
    })
    expect(
      catalogMetadata('A', 'B', 120, {
        tags: [
          { id: 'spotify_url', value: 'https://open.spotify.com/track/' + id + '?si=private' },
          { id: 'spotify_id', value: 'C1'.repeat(11) }
        ]
      })
    ).toEqual({ artist: 'A', title: 'B', duration: 120 })
  })

  it('omits incomplete, path-like or invalid fields', () => {
    for (const title of ['', undefined, 'C:\\music\\test.mp3', '/Users/demo/a', 'file:///example'])
      expect(catalogMetadata('A', title, 120, {})).toBeNull()
    for (const duration of [0, NaN, undefined, Infinity])
      expect(catalogMetadata('A', 'B', duration, {})).toBeNull()
  })
})
