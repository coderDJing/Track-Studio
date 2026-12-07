import { describe, expect, it } from 'vitest'
import {
  DEFAULT_METADATA_FILL_AUTO_PERCENT,
  DEFAULT_METADATA_FILL_CONFIRM_PERCENT,
  METADATA_FILL_COVER_DIFF,
  METADATA_FILL_PAREN_DISTANCE,
  diffMetadataFillWrite,
  metadataDurationDistance,
  metadataFillSourceOrder,
  metadataStringDistance,
  normalizeMetadataFillSourcePreference,
  normalizeMetadataFillThresholds,
  planMetadataFillAction,
  preferMetadataFillCandidate,
  scoreMetadataFill,
  shouldStopMetadataFillSearch,
  type MetadataFillObservation,
  type MetadataFillSource
} from './metadataFillConfidence'

const track = (overrides: MetadataFillObservation = {}): MetadataFillObservation => ({
  title: 'Midnight',
  artist: 'DJ Nova',
  durationSeconds: 200,
  year: '1999',
  album: 'Local Album',
  ...overrides
})

describe('metadata string distance', () => {
  it('ignores case, punctuation, accents, and a leading The', () => {
    expect(metadataStringDistance('Hello, World!', 'hello world')).toBe(0)
    expect(metadataStringDistance('Café Del Mar', 'Cafe Del Mar')).toBe(0)
    expect(metadataStringDistance('The Chemical Brothers', 'chemical brothers')).toBe(0)
  })

  it('treats feat. credits and parenthetical notes as smaller than a different title', () => {
    const featured = metadataStringDistance('DJ Nova feat. Guest', 'DJ Nova')
    const featuring = metadataStringDistance('DJ Nova featuring Guest', 'DJ Nova ft. Guest')
    const parenthetical = metadataStringDistance('Midnight (Extended Mix)', 'Midnight (Radio Edit)')
    expect(featuring).toBe(0)
    expect(featured).toBeGreaterThan(0)
    expect(featured).toBeLessThanOrEqual(0.2)
    expect(parenthetical).toBe(METADATA_FILL_PAREN_DISTANCE)
    expect(metadataStringDistance('Midnight', 'Completely Different')).toBeGreaterThan(0.5)
  })
})

describe('metadata fill score', () => {
  it('scores an exact identity as high confidence without needing an album', () => {
    const score = scoreMetadataFill(track(), {
      ...track(),
      album: 'A Different Release',
      label: 'Another Label',
      acoustIdScore: 1
    })
    expect(score.percent).toBe(100)
    expect(score.tier).toBe('high')
    expect(score.fields).not.toHaveProperty('album')
    expect(score.fields).not.toHaveProperty('label')
  })

  it('keeps a year mismatch inside the auto-write band', () => {
    const score = scoreMetadataFill(track(), { ...track(), year: '1980', acoustIdScore: 1 })
    expect(score.percent).toBeGreaterThanOrEqual(DEFAULT_METADATA_FILL_AUTO_PERCENT)
    expect(score.tier).toBe('high')
    expect(score.fields.year).toBe(1)
  })

  it('asks for confirmation when only the title disagrees and the fingerprint agrees', () => {
    const score = scoreMetadataFill(track(), {
      ...track(),
      title: 'Completely Different',
      acoustIdScore: 1
    })
    expect(score.tier).toBe('medium')
    expect(score.percent).toBeGreaterThanOrEqual(DEFAULT_METADATA_FILL_CONFIRM_PERCENT)
    expect(score.percent).toBeLessThan(DEFAULT_METADATA_FILL_AUTO_PERCENT)
  })

  it('only displays a candidate when title and artist both disagree', () => {
    const score = scoreMetadataFill(track(), {
      ...track(),
      title: 'Completely Different',
      artist: 'Someone Else',
      acoustIdScore: 1
    })
    expect(score.tier).toBe('low')
    expect(score.percent).toBeLessThan(DEFAULT_METADATA_FILL_CONFIRM_PERCENT)
  })

  it('does not auto-write a fingerprint fill when the local title and artist are empty', () => {
    const score = scoreMetadataFill(track({ title: '', artist: '' }), {
      title: 'Midnight',
      artist: 'DJ Nova',
      durationSeconds: 200,
      acoustIdScore: 0.99
    })
    expect(score.tier).toBe('medium')
    expect(score.fields.fingerprint).toBeCloseTo(0.01)
  })

  it('renormalizes when no fingerprint is available and still auto-writes a close tag match', () => {
    const score = scoreMetadataFill(track(), track())
    expect(score.percent).toBe(100)
    expect(score.tier).toBe('high')
    expect(score.fields.fingerprint).toBeUndefined()
  })

  it('treats a two-second duration gap as agreement and a long gap as a real penalty', () => {
    expect(metadataDurationDistance(180, 182)).toBe(0)
    expect(metadataDurationDistance(180, 183)).toBeGreaterThan(0)
    const far = scoreMetadataFill(track(), { ...track(), durationSeconds: 400 })
    expect(far.fields.duration).toBe(1)
    expect(far.tier).not.toBe('high')
  })

  it('uses caller thresholds instead of the defaults', () => {
    const thresholds = normalizeMetadataFillThresholds(80, 50)
    const score = scoreMetadataFill(
      track(),
      { ...track(), title: 'Completely Different', acoustIdScore: 1 },
      thresholds
    )
    expect(score.percent).toBeGreaterThanOrEqual(50)
    expect(score.percent).toBeLessThan(80)
    expect(score.tier).toBe('medium')
  })
})

describe('metadata fill thresholds and source order', () => {
  it('defaults to 96 / 60 and keeps the confirmation band below auto-write', () => {
    expect(normalizeMetadataFillThresholds(undefined, undefined)).toEqual({
      autoPercent: 96,
      confirmPercent: 60
    })
    expect(normalizeMetadataFillThresholds(96, 99)).toEqual({
      autoPercent: 96,
      confirmPercent: 95
    })
    expect(normalizeMetadataFillThresholds('nope', 'nope')).toEqual({
      autoPercent: 96,
      confirmPercent: 60
    })
    expect(normalizeMetadataFillThresholds('90', '70')).toEqual({
      autoPercent: 90,
      confirmPercent: 70
    })
  })

  it('prefers the configured source only when the scores are close', () => {
    expect(normalizeMetadataFillSourcePreference('discogs')).toBe('discogs')
    expect(normalizeMetadataFillSourcePreference('other')).toBe('acoustid')
    expect(metadataFillSourceOrder('discogs')).toEqual(['discogs', 'acoustid', 'musicbrainz'])
    const lowerPreferred: { percent: number; source: MetadataFillSource } = {
      percent: 90,
      source: 'discogs'
    }
    const slightlyHigher: { percent: number; source: MetadataFillSource } = {
      percent: 91,
      source: 'musicbrainz'
    }
    const clearlyHigher: { percent: number; source: MetadataFillSource } = {
      percent: 94,
      source: 'musicbrainz'
    }
    expect(preferMetadataFillCandidate(null, lowerPreferred, 'discogs')).toBe(lowerPreferred)
    expect(preferMetadataFillCandidate(slightlyHigher, lowerPreferred, 'discogs')).toBe(
      lowerPreferred
    )
    expect(preferMetadataFillCandidate(lowerPreferred, clearlyHigher, 'discogs')).toBe(
      clearlyHigher
    )
  })

  it('stops searching once a high match exists and the preferred source is settled', () => {
    expect(
      shouldStopMetadataFillSearch({
        tried: ['acoustid'],
        unavailable: [],
        preference: 'acoustid',
        bestPercent: 96,
        autoPercent: 96
      })
    ).toBe(true)
    expect(
      shouldStopMetadataFillSearch({
        tried: ['musicbrainz'],
        unavailable: ['acoustid'],
        preference: 'acoustid',
        bestPercent: 99,
        autoPercent: 96
      })
    ).toBe(true)
    expect(
      shouldStopMetadataFillSearch({
        tried: ['musicbrainz'],
        unavailable: [],
        preference: 'discogs',
        bestPercent: 99,
        autoPercent: 96
      })
    ).toBe(false)
    expect(
      shouldStopMetadataFillSearch({
        tried: ['acoustid'],
        unavailable: [],
        preference: 'acoustid',
        bestPercent: 95,
        autoPercent: 96
      })
    ).toBe(false)
  })
})

describe('metadata fill decision', () => {
  it('writes high matches, queues medium ones, and withholds low ones and version conflicts', () => {
    expect(planMetadataFillAction({ tier: 'high', diffCount: 2, versionConflict: false })).toBe(
      'write'
    )
    expect(planMetadataFillAction({ tier: 'medium', diffCount: 1, versionConflict: false })).toBe(
      'confirm'
    )
    expect(planMetadataFillAction({ tier: 'low', diffCount: 3, versionConflict: false })).toBe(
      'display'
    )
    expect(planMetadataFillAction({ tier: 'high', diffCount: 2, versionConflict: true })).toBe(
      'version-review'
    )
    expect(planMetadataFillAction({ tier: 'low', diffCount: 2, versionConflict: true })).toBe(
      'display'
    )
    expect(planMetadataFillAction({ tier: 'high', diffCount: 0, versionConflict: false })).toBe(
      'skip'
    )
  })

  it('lists only the fields that would actually change', () => {
    const diffs = diffMetadataFillWrite(track({ hasCover: false, genre: 'House' }), {
      title: 'Midnight',
      artist: 'DJ Nova',
      genre: 'Techno',
      label: 'Anjunabeats',
      coverDataUrl: 'data:image/jpeg;base64,abc'
    })
    expect(diffs).toEqual([
      { field: 'genre', before: 'House', after: 'Techno' },
      { field: 'label', before: '', after: 'Anjunabeats' },
      { field: 'cover', before: '', after: METADATA_FILL_COVER_DIFF.add }
    ])
  })
})
